package com.omybuds.manager.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

/** Last known copy of a driver's delivery (driver-safe projection only), for offline viewing. */
@Entity(tableName = "cached_deliveries")
data class CachedDelivery(
    @PrimaryKey val id: Int,
    val scope: String, // active | history
    val json: String,
    val updatedAtMs: Long,
)

/** A delivery status change made on the device, waiting to reach the server. */
@Entity(tableName = "pending_operations")
data class PendingOperation(
    @PrimaryKey val operationId: String, // UUID; the server ignores replays of the same id
    val deliveryId: Int,
    val toStatus: String,
    val occurredAt: String,
    val note: String?,
    val idVerified: Boolean?,
    val failureReason: String?,
    val attempts: Int = 0,
    val lastError: String? = null,
    val createdAtMs: Long,
)

@Dao
interface DeliveryDao {
    @Query("SELECT * FROM cached_deliveries WHERE scope = :scope ORDER BY id")
    fun observe(scope: String): Flow<List<CachedDelivery>>

    @Query("SELECT * FROM cached_deliveries WHERE id = :id")
    suspend fun get(id: Int): CachedDelivery?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(items: List<CachedDelivery>)

    @Query("DELETE FROM cached_deliveries WHERE scope = :scope")
    suspend fun clearScope(scope: String)

    @Transaction
    suspend fun replaceScope(scope: String, items: List<CachedDelivery>) {
        clearScope(scope)
        upsert(items)
    }

    @Query("DELETE FROM cached_deliveries")
    suspend fun clearAll()
}

@Dao
interface PendingOperationDao {
    @Query("SELECT * FROM pending_operations ORDER BY createdAtMs")
    suspend fun all(): List<PendingOperation>

    @Query("SELECT * FROM pending_operations ORDER BY createdAtMs")
    fun observe(): Flow<List<PendingOperation>>

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(op: PendingOperation)

    @Query("DELETE FROM pending_operations WHERE operationId = :id")
    suspend fun delete(id: String)

    @Query("UPDATE pending_operations SET attempts = attempts + 1, lastError = :error WHERE operationId = :id")
    suspend fun markFailed(id: String, error: String)

    @Query("DELETE FROM pending_operations")
    suspend fun clearAll()
}

@Database(entities = [CachedDelivery::class, PendingOperation::class], version = 1, exportSchema = true)
abstract class LocalDb : RoomDatabase() {
    abstract fun deliveries(): DeliveryDao
    abstract fun pending(): PendingOperationDao

    companion object {
        fun create(context: Context): LocalDb =
            Room.databaseBuilder(context, LocalDb::class.java, "omb-local.db").build()
    }
}
