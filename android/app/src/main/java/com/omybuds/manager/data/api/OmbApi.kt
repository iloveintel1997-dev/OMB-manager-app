package com.omybuds.manager.data.api

import kotlinx.serialization.json.JsonObject
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

/** The app talks only to the Omybuds backend. No WooCommerce or database credentials live in the app. */
interface OmbApi {
    @POST("auth/login") suspend fun login(@Body body: LoginRequest): TokenPair
    @POST("auth/logout") suspend fun logout(@Body body: RefreshRequest): retrofit2.Response<Unit>
    @GET("auth/me") suspend fun me(): Me
    @POST("auth/change-password") suspend fun changePassword(@Body body: ChangePasswordRequest): retrofit2.Response<Unit>

    @GET("dashboard") suspend fun dashboard(@Query("from") from: String, @Query("to") to: String, @Query("tzOffsetMinutes") tz: Int): Dashboard

    @GET("orders") suspend fun orders(@Query("q") q: String?, @Query("status") status: String?, @Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 30): Page<OrderSummary>
    @GET("orders/{id}") suspend fun order(@Path("id") id: Int): OrderDetail
    @POST("orders/{id}/notes") suspend fun addOrderNote(@Path("id") id: Int, @Body body: NoteRequest): JsonObject
    @GET("drivers/inventory/overview") suspend fun driversStock(): DriversStock
    @GET("reports/driver-stock") suspend fun driverReportStatus(): DriverReportStatus
    @POST("reports/driver-stock/send") suspend fun sendDriverReport(): ReportRun
    @POST("drivers/inventory/google-sheets/sync") suspend fun syncAllSheets(): SheetSyncAll
    @GET("reviews") suspend fun reviews(@Query("status") status: String, @Query("fresh") fresh: Boolean? = null): ReviewList
    @POST("reviews/{wcOrderId}/approve") suspend fun approveOrderReview(@Path("wcOrderId") wcOrderId: Int): ReviewActionResult
    @POST("reviews/{wcOrderId}/reject") suspend fun rejectOrderReview(@Path("wcOrderId") wcOrderId: Int): ReviewActionResult
    @POST("orders/{id}/address") suspend fun changeOrderAddress(@Path("id") id: Int, @Body body: OrderAddressRequest): OrderAddressResult
    @POST("orders/{id}/status") suspend fun setOrderStatus(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: OrderStatusRequest): JobAccepted

    @GET("deliveries") suspend fun deliveries(@Query("status") status: String?, @Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 50): DeliveryPage
    @POST("deliveries/{id}/assign") suspend fun assign(@Path("id") id: Int, @Body body: AssignRequest): JsonObject
    @GET("deliveries/{id}/driver-message") suspend fun driverMessage(@Path("id") id: Int, @Query("driverId") driverId: Int? = null): DriverMessage
    @POST("deliveries/{id}/status") suspend fun staffDeliveryStatus(@Path("id") id: Int, @Body body: DeliveryStatusRequest): JsonObject
    @GET("drivers") suspend fun drivers(): Items<Driver>
    @POST("drivers") suspend fun createDriver(@Body body: CreateDriverRequest): IdOnly
    @GET("drivers/shifts") suspend fun driverShifts(): DriverShiftRows
    @GET("drivers/{id}/shift") suspend fun driverShift(@Path("id") id: Int): DriverShiftDetail
    @POST("drivers/{id}/shift/close") suspend fun closeDriverShift(@Path("id") id: Int, @Body body: CloseShiftRequest): ClosedShift
    @GET("drivers/{id}/inventory") suspend fun driverSheet(@Path("id") id: Int): DriverSheet
    @GET("drivers/inventory/catalog") suspend fun sheetCatalog(): Items<CatalogProduct>
    @POST("drivers/{id}/inventory/adjust") suspend fun sheetAdjust(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: SheetAdjust): DriverSheet
    @POST("drivers/{id}/inventory/set") suspend fun sheetSet(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: SheetSet): DriverSheet
    @POST("drivers/{id}/inventory/add") suspend fun sheetAdd(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: SheetAdd): DriverSheet
    @POST("drivers/{id}/inventory/remove") suspend fun sheetRemove(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: SheetRemove): DriverSheet
    @POST("drivers/{id}/inventory/import") suspend fun sheetImport(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: SheetImportRequest): SheetImportResult
    @POST("drivers/{id}/inventory/google-sheet") suspend fun linkGoogleSheet(@Path("id") id: Int, @Body body: GoogleSheetLinkRequest): GoogleSheetResponse
    @POST("drivers/{id}/inventory/google-sheet/sync") suspend fun syncGoogleSheet(@Path("id") id: Int): GoogleSheetResponse
    @POST("drivers/{id}/inventory/google-sheet/undo") suspend fun undoSheetSync(@Path("id") id: Int): SheetUndoResult
    @GET("driver/shift") suspend fun myShift(): MyShift
    @GET("driver/inventory") suspend fun mySheet(): DriverSheet
    @DELETE("drivers/{id}") suspend fun deleteDriver(@Path("id") id: Int): DriverDeleteResult
    @PATCH("drivers/{id}") suspend fun updateDriver(@Path("id") id: Int, @Body body: UpdateDriverRequest): IdOnly
    @POST("users") suspend fun createUser(@Body body: CreateUserRequest): IdOnly

    @GET("delivery-zones") suspend fun zones(): ZoneList
    @POST("delivery-zones") suspend fun createZone(@Body body: ZoneRequest): IdOnly
    @PATCH("delivery-zones/{id}") suspend fun updateZone(@Path("id") id: Int, @Body body: ZoneRequest): IdOnly
    @PUT("delivery-zones/{id}/drivers") suspend fun setZoneDrivers(@Path("id") id: Int, @Body body: ZoneDriversRequest): ZoneList
    @GET("delivery-zones/website-cities") suspend fun websiteCities(): WebsiteCities
    @POST("delivery-zones/website-cities/sync") suspend fun syncWebsiteCities(): CitySyncResult
    @POST("delivery-zones/website-cities/extra") suspend fun addExtraCity(@Body body: ExtraCityRequest): OkResult
    @DELETE("delivery-zones/website-cities/extra/{city}") suspend fun removeExtraCity(@Path("city") city: String): OkResult
    @GET("delivery-zones/match") suspend fun matchZone(@Query("postcode") postcode: String?, @Query("city") city: String?): ZoneMatch

    @GET("deliveries/{id}/settlement") suspend fun settlement(@Path("id") id: Int): Settlement
    @GET("deliveries/settlements") suspend fun settlements(@Query("from") from: String?, @Query("to") to: String?, @Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 100): Page<SettlementRow>

    @GET("driver/deliveries") suspend fun myDeliveries(@Query("scope") scope: String): Items<DriverDelivery>
    @GET("driver/deliveries/{id}") suspend fun myDelivery(@Path("id") id: Int): DriverDelivery
    @POST("driver/deliveries/{id}/status") suspend fun driverStatus(@Path("id") id: Int, @Body body: DeliveryStatusRequest): JsonObject

    @GET("inventory/items") suspend fun inventory(@Query("q") q: String?, @Query("filter") filter: String, @Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 100): Page<InventoryItem>
    @GET("manual-sales") suspend fun manualSales(@Query("days") days: Int = 30, @Query("q") q: String? = null, @Query("status") status: String? = null): ManualSaleList
    @GET("manual-sales/customer-lookup") suspend fun manualCustomerLookup(@Query("phone") phone: String): ManualCustomerLookup
    @POST("manual-sales") suspend fun createManualSale(@Header("Idempotency-Key") key: String, @Body body: ManualSaleRequest): ManualSale
    @POST("manual-sales/{id}/void") suspend fun voidManualSale(@Path("id") id: Int, @Body body: VoidRequest): ManualSale
    @POST("manual-sales/{id}/deliver") suspend fun deliverManualSale(@Path("id") id: Int): ManualSale
    @GET("inventory/products") suspend fun stockProducts(@Query("q") q: String?, @Query("filter") filter: String): StockOverview
    @POST("inventory/items/{id}/receive") suspend fun receiveStock(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: StockAmountRequest): JsonObject
    @POST("inventory/items/{id}/count") suspend fun countStock(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: StockAmountRequest): JsonObject
    @POST("inventory/items/{id}/adjust") suspend fun adjustStock(@Path("id") id: Int, @Header("Idempotency-Key") key: String, @Body body: StockAdjustRequest): JsonObject
    @POST("inventory/items/{id}/alert-level") suspend fun stockAlertLevel(@Path("id") id: Int, @Body body: StockAmountRequest): JsonObject
    @POST("inventory/settings") suspend fun stockSettings(@Body body: StockSettingsRequest): StockSettingsResult
    @POST("inventory/website-sync") suspend fun stockWebsiteSync(): QueuedResult
    @POST("inventory/adjustments") suspend fun adjust(@Header("Idempotency-Key") key: String, @Body body: AdjustmentRequest): JsonObject

    @GET("customers") suspend fun customers(
        @Query("q") q: String?, @Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 50, @Query("segment") segment: String? = null,
        @Query("city") city: String? = null, @Query("minPoints") minPoints: Int? = null, @Query("minOrders") minOrders: Int? = null, @Query("maxOrders") maxOrders: Int? = null,
        @Query("minSpent") minSpent: Int? = null, @Query("orderedWithinDays") orderedWithinDays: Int? = null, @Query("notOrderedDays") notOrderedDays: Int? = null,
        @Query("account") account: String? = null, @Query("bonus") bonus: String? = null, @Query("sort") sort: String? = null,
    ): Page<CustomerRow>
    @GET("customers/cities") suspend fun customerCities(): CityList
    @POST("customers/{id}/reviews/{commentId}/delete") suspend fun deleteCustomerReview(@Path("id") id: Int, @Path("commentId") commentId: Int): ReviewDeleteResult
    @GET("customers/{id}") suspend fun customer(@Path("id") id: Int): CustomerProfile
    @GET("customers/{id}/website") suspend fun customerWebsite(@Path("id") id: Int): CustomerWebsite
    @POST("customers/{id}/block") suspend fun blockCustomer(@Path("id") id: Int, @Body body: BlockRequest): BlockResult
    @POST("customers/{id}/unblock") suspend fun unblockCustomer(@Path("id") id: Int): BlockResult
    @POST("customers/{id}/notes") suspend fun addCustomerNote(@Path("id") id: Int, @Body body: CustomerNoteRequest): JsonObject
    @POST("inventory/website-status") suspend fun setWebsiteStatus(@Body body: WebStatusRequest): WebStatusResult
    @GET("expenses") suspend fun expenses(@Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 50): JsonPage
    @GET("suppliers") suspend fun suppliers(): List<JsonObject>
    @GET("users") suspend fun users(@Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 100): JsonPage
    @GET("users") suspend fun staffUsers(@Query("page") page: Int = 1, @Query("pageSize") pageSize: Int = 100): StaffUserPage
    @PATCH("users/{id}") suspend fun updateUser(@Path("id") id: Int, @Body body: UpdateUserRequest): StaffUser
    @GET("sync/status") suspend fun syncStatus(): JsonObject
    @POST("notifications/test") suspend fun testPush(): PushTestResult
    @GET("app/latest") suspend fun appLatest(): AppRelease
    @POST("app/crash") suspend fun reportCrash(@Body body: CrashReport): OkResult
    @Streaming @GET("app/download") suspend fun downloadApk(): ResponseBody
    @POST("sync/reconcile/orders") suspend fun resyncOrders(@Body body: ResyncRequest): ResyncResult

    @GET("reports/financial") suspend fun financial(@Query("from") from: String, @Query("to") to: String, @Query("tzOffsetMinutes") tz: Int): FinancialSummary
    @Streaming @GET("reports/financial.csv") suspend fun financialCsv(@Query("from") from: String, @Query("to") to: String, @Query("tzOffsetMinutes") tz: Int): ResponseBody
    @Streaming @GET("reports/financial.pdf") suspend fun financialPdf(@Query("from") from: String, @Query("to") to: String, @Query("tzOffsetMinutes") tz: Int): ResponseBody

    // Daily report and the stock update template (one main stock, 2026-12-17).
    @GET("reports/daily") suspend fun dailyReport(@Query("date") date: String?): DailyReport
    @GET("reports/daily/dashboard") suspend fun dailyDashboard(): DailySnapshot
    @POST("reports/daily/refresh") suspend fun refreshDaily(): DailySnapshot
    @Streaming @GET("reports/daily/file") suspend fun dailyReportFile(@Query("date") date: String?): ResponseBody
    @POST("reports/daily/send") suspend fun sendDailyReport(@Body body: DateRequest): DailyRun
    @Streaming @GET("inventory/template") suspend fun stockTemplate(): ResponseBody
    @GET("inventory/grid") suspend fun stockGrid(): StockGrid
    @POST("inventory/grid") suspend fun saveStockGrid(@Header("Idempotency-Key") key: String, @Body body: GridRequest): StockImportResult
    @GET("orders/attention") suspend fun ordersAttention(): OrdersAttention
    @POST("orders/complete-delivered") suspend fun completeDelivered(): CompleteAllResult
    @POST("orders/complete-many") suspend fun completeMany(@Body body: CompleteManyRequest): CompleteAllResult
    @GET("manual-sales/{id}/driver-message") suspend fun phoneDriverMessage(@Path("id") id: Int, @Query("driverId") driverId: Int? = null): DriverMessage
    @POST("orders/{id}/items/swap") suspend fun swapOrderItem(@Path("id") id: Int, @Body body: SwapItemRequest): SwapItemResult
    @POST("inventory/template/import") suspend fun importStockTemplate(@Body body: StockImportRequest): StockImportResult

    @POST("notifications/device-tokens") suspend fun registerDevice(@Body body: DeviceTokenRequest): retrofit2.Response<Unit>
}
