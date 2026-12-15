package com.omybuds.manager.data.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.omybuds.manager.OmbApp
import java.util.concurrent.TimeUnit

/** Sends queued delivery status changes once the device is online. */
class FlushWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as OmbApp).container
        if (container.tokens.current() == null) return Result.success()
        return when (container.deliveries.flushPending()) {
            DeliveryRepository.FlushResult.DONE -> Result.success()
            DeliveryRepository.FlushResult.RETRY_LATER -> if (runAttemptCount < 50) Result.retry() else Result.failure()
        }
    }

    companion object {
        private const val NAME = "omb-flush-delivery-ops"
        fun schedule(context: Context) {
            val req = OneTimeWorkRequestBuilder<FlushWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, req)
        }
    }
}
