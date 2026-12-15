package com.omybuds.manager.data.sync

import com.omybuds.manager.data.api.DeliveryStatusRequest
import com.omybuds.manager.data.api.DriverDelivery
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.api.ombJson
import com.omybuds.manager.data.local.CachedDelivery
import com.omybuds.manager.data.local.LocalDb
import com.omybuds.manager.data.local.PendingOperation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException
import java.io.IOException
import java.time.Instant
import java.util.UUID

/** Driver deliveries: server first, local cache for offline viewing, durable queue for status changes. */
class DeliveryRepository(
    private val api: OmbApi,
    private val db: LocalDb,
    private val scheduleFlush: () -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) {
    fun observe(scope: String): Flow<List<DriverDelivery>> =
        db.deliveries().observe(scope).map { rows -> rows.mapNotNull { decode(it.json) } }

    fun pending(): Flow<List<PendingOperation>> = db.pending().observe()

    /** Refreshes the cache from the server. Returns null on success, or an error to show (cache stays). */
    suspend fun refresh(scope: String): Throwable? = try {
        // Flush queued changes first so the server copy reflects what the driver already did.
        flushPending()
        val items = api.myDeliveries(scope).items
        db.deliveries().replaceScope(scope, items.map { CachedDelivery(it.id, scope, ombJson.encodeToString(DriverDelivery.serializer(), it), now()) })
        null
    } catch (e: Exception) {
        e
    }

    suspend fun cached(id: Int): DriverDelivery? = db.deliveries().get(id)?.let { decode(it.json) }

    /**
     * Records a status change. It is stored locally first, then sent. If the network is down the
     * WorkManager job retries; the operationId makes replays safe on the server.
     */
    suspend fun changeStatus(
        delivery: DriverDelivery,
        toStatus: String,
        note: String? = null,
        idVerified: Boolean? = null,
        failureReason: String? = null,
    ): String {
        val op = PendingOperation(
            operationId = UUID.randomUUID().toString(),
            deliveryId = delivery.id,
            toStatus = toStatus,
            occurredAt = Instant.ofEpochMilli(now()).toString(),
            note = note,
            idVerified = idVerified,
            failureReason = failureReason,
            createdAtMs = now(),
        )
        db.pending().insert(op)
        // Optimistic local update so the driver sees the new status offline.
        val updated = delivery.copy(status = toStatus, idVerified = idVerified ?: delivery.idVerified)
        db.deliveries().get(delivery.id)?.let {
            db.deliveries().upsert(listOf(it.copy(json = ombJson.encodeToString(DriverDelivery.serializer(), updated), updatedAtMs = now())))
        }
        flushPending()
        scheduleFlush()
        return op.operationId
    }

    enum class FlushResult { DONE, RETRY_LATER }

    /**
     * Sends queued operations in order. Network errors stop the flush (retry later).
     * A 4xx rejection (e.g. the job was reassigned) drops that operation and keeps its error visible
     * in the log, because retrying a rejected change can never succeed.
     */
    private val flushLock = Mutex()

    suspend fun flushPending(): FlushResult = flushLock.withLock {
        for (op in db.pending().all()) {
            try {
                api.driverStatus(
                    op.deliveryId,
                    DeliveryStatusRequest(
                        toStatus = op.toStatus,
                        operationId = op.operationId,
                        occurredAt = op.occurredAt,
                        note = op.note,
                        idVerified = op.idVerified,
                        failureReason = op.failureReason,
                    ),
                )
                db.pending().delete(op.operationId)
            } catch (e: IOException) {
                db.pending().markFailed(op.operationId, "offline")
                return@withLock FlushResult.RETRY_LATER
            } catch (e: HttpException) {
                if (e.code() in 400..499 && e.code() != 401 && e.code() != 429) {
                    rejected.add(RejectedOperation(op, e.code()))
                    db.pending().delete(op.operationId)
                } else {
                    db.pending().markFailed(op.operationId, "http ${e.code()}")
                    return@withLock FlushResult.RETRY_LATER
                }
            }
        }
        FlushResult.DONE
    }

    data class RejectedOperation(val op: PendingOperation, val httpCode: Int)
    /** Operations the server refused during this app run; the UI shows them so nothing fails silently. */
    val rejected = java.util.concurrent.CopyOnWriteArrayList<RejectedOperation>()

    suspend fun clear() {
        db.deliveries().clearAll()
        db.pending().clearAll()
    }

    private fun decode(json: String) = runCatching { ombJson.decodeFromString(DriverDelivery.serializer(), json) }.getOrNull()
}
