package com.omybuds.manager.data.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

// Money values arrive as decimal strings (e.g. "12.50") and are kept as strings to avoid float errors.

@Serializable data class LoginRequest(val email: String, val password: String, val deviceName: String? = null)
@Serializable data class RefreshRequest(val refreshToken: String)
@Serializable data class ChangePasswordRequest(val currentPassword: String, val newPassword: String)

@Serializable
data class TokenPair(
    val accessToken: String,
    val accessTokenExpiresIn: Long,
    val refreshToken: String,
    val refreshTokenExpiresAt: String,
)

@Serializable
data class Me(
    val id: Int,
    val email: String,
    val displayName: String,
    val roles: List<String> = emptyList(),
    val permissions: List<String> = emptyList(),
    val driverId: Int? = null,
    val mustChangePassword: Boolean = false,
)

@Serializable data class Page<T>(val items: List<T>, val total: Int = 0, val page: Int = 1, val pageSize: Int = 0)
@Serializable data class Items<T>(val items: List<T>)

@Serializable data class DriverRef(val id: Int, val name: String, val phone: String? = null)
@Serializable data class ZoneRef(val id: Int = 0, val name: String)
@Serializable data class DeliveryRef(val id: Int, val status: String, val driver: DriverRef? = null, val zone: ZoneRef? = null, val suggestedDriver: DriverRef? = null)

@Serializable
data class OrderSummary(
    val id: Int,
    val wcOrderId: Int,
    val wcOrderNumber: String,
    val status: String,
    val total: String,
    val currency: String = "CAD",
    val paymentMethodTitle: String? = null,
    val dateCreated: String,
    val customerName: String? = null,
    val deliveryAddress: kotlinx.serialization.json.JsonElement? = null,
    val deliveryJob: DeliveryRef? = null,
    /** The customer (or their phone/email) is blocked for spam orders. */
    val customerBlocked: Boolean = false,
)

@Serializable
data class OrderItem(
    val id: Int,
    val name: String,
    val quantity: Int,
    val total: String,
    val isBundleContainer: Boolean = false,
    val parentLineItemId: Int? = null,
    val wcLineItemId: Int = 0,
    val wcProductId: Int = 0,
    val wcVariationId: Int = 0,
)

@Serializable data class OrderNote(val id: Int, val body: String, val createdAt: String, val wcNoteId: Int? = null)
@Serializable data class StatusHistory(val id: Int, val fromStatus: String? = null, val toStatus: String, val changedAt: String, val source: String? = null)
@Serializable data class DeliveryEvent(val id: Int, val fromStatus: String? = null, val toStatus: String, val occurredAt: String, val note: String? = null)

@Serializable
data class DeliveryJobDetail(
    val id: Int,
    val status: String,
    val version: Int = 0,
    val idVerified: Boolean = false,
    val failureReason: String? = null,
    val driver: DriverRef? = null,
    val zone: ZoneRef? = null,
    val suggestedDriver: DriverRef? = null,
    val suggestionReason: String? = null,
    val deliveredAt: String? = null,
    val events: List<DeliveryEvent> = emptyList(),
)

@Serializable
data class PaymentRecon(val status: String, val expectedAmount: String, val receivedAmount: String = "0.00", val method: String? = null)

@Serializable
data class ProfitSnapshot(
    val netProductRevenue: String? = null,
    val cogs: String? = null,
    val grossProfit: String? = null,
    val missingCostLines: Int = 0,
)

@Serializable
data class OrderDetail(
    val id: Int,
    val wcOrderNumber: String,
    val status: String,
    val total: String,
    val subtotal: String = "0.00",
    val discountTotal: String = "0.00",
    val shippingTotal: String = "0.00",
    val feeTotal: String = "0.00",
    val refundTotal: String = "0.00",
    val paymentMethodTitle: String? = null,
    val dateCreated: String,
    val customerName: String? = null,
    val customerPhone: String? = null,
    val customerEmail: String? = null,
    val deliveryAddress: JsonElement? = null,
    val customerNote: String? = null,
    val items: List<OrderItem> = emptyList(),
    val statusHistory: List<StatusHistory> = emptyList(),
    val notes: List<OrderNote> = emptyList(),
    val deliveryJob: DeliveryJobDetail? = null,
    val paymentRecon: PaymentRecon? = null,
    val profitSnapshot: ProfitSnapshot? = null,
    val customerBlocked: CustomerBlockFlag? = null,
)

@Serializable data class NoteRequest(val body: String, val pushToWoo: Boolean = false)
@Serializable data class OrderStatusRequest(val status: String, val reason: String? = null)
@Serializable data class JobAccepted(val jobId: Int, val status: String, val orderStatus: String? = null)
@Serializable data class AssignRequest(val driverId: Int, val reason: String? = null)

@Serializable
data class StaffDelivery(
    val id: Int,
    val status: String,
    val driver: DriverRef? = null,
    val zone: ZoneRef? = null,
    val suggestedDriver: DriverRef? = null,
    val suggestionReason: String? = null,
    val order: DeliveryOrder,
)
@Serializable data class DeliveryOrder(val id: Int = 0, val wcOrderNumber: String, val customerName: String? = null, val total: String, val status: String, val dateCreated: String, val deliveryAddress: kotlinx.serialization.json.JsonElement? = null, val paymentMethodTitle: String? = null)
@Serializable data class DeliveryPage(val items: List<StaffDelivery> = emptyList(), val total: Int = 0, val counts: Map<String, Int> = emptyMap())

@Serializable
data class Driver(
    val id: Int,
    val name: String,
    val phone: String? = null,
    val userId: Int? = null,
    val zones: List<DriverZoneRef> = emptyList(),
    val employmentStatus: String = "ACTIVE",
    val activeDeliveries: Int = 0,
    val delivered: Int = 0,
    val failed: Int = 0,
    val whatsapp: String? = null,
    val deliveredLast24h: Int = 0,
    val current: List<DriverJob> = emptyList(),
    /** Driver whose stock sheet this driver uses (works as a pair); null = own sheet. */
    val stockHolderId: Int? = null,
    val stockPartnerId: Int? = null,
)

@Serializable data class DriverJob(
    val jobId: Int, val orderId: Int, val orderNumber: String, val status: String, val customerName: String? = null, val zone: String? = null, val address: String? = null,
    val total: String? = null, val payment: String? = null, val items: Int = 0, val since: String? = null,
)

@Serializable data class DriverZoneRef(val id: Int, val name: String, val isPrimary: Boolean = false)

@Serializable data class DriverItem(val name: String, val quantity: Int)

/** Driver-safe projection: no costs, margins or customer history. */
@Serializable
data class DriverDelivery(
    val id: Int,
    val version: Int,
    val status: String,
    val orderNumber: String,
    val customerFirstName: String? = null,
    val customerPhone: String? = null,
    val deliveryAddress: JsonElement? = null,
    val instructions: String? = null,
    val items: List<DriverItem> = emptyList(),
    val paymentMethod: String? = null,
    val amountToCollect: String? = null,
    val idVerified: Boolean = false,
    val scheduledFor: String? = null,
)

@Serializable
data class DeliveryStatusRequest(
    val toStatus: String,
    val operationId: String,
    val occurredAt: String? = null,
    val note: String? = null,
    val idVerified: Boolean? = null,
    val failureReason: String? = null,
    val expectedVersion: Int? = null,
)

@Serializable
data class InventoryItem(
    val id: Int,
    val wcProductId: Int,
    val wcVariationId: Int = 0,
    val label: String,
    val onHand: Int,
    val lowStockThreshold: Int,
    val retailPrice: String? = null,
    val wooStockStatus: String? = null,
    val imageUrl: String? = null,
    val alert: String? = null,
    val unitCost: String? = null,
    /** False until the item has any ledger movement (opening count); its 0 then means "unknown". */
    val counted: Boolean = true,
)

@Serializable
data class AdjustmentRequest(
    val wcProductId: Int,
    val wcVariationId: Int,
    val quantityDelta: Int,
    val reason: String,
    val note: String? = null,
    val pushStockStatusToWoo: Boolean = false,
)

@Serializable data class DriverPerf(val driverId: Int, val name: String, val delivered: Int = 0, val failed: Int = 0, val avgMinutes: Int? = null)

@Serializable
data class Operations(
    val ordersTotal: Int = 0,
    val pendingOrders: Int = 0,
    val completedOrders: Int = 0,
    val cancelledOrders: Int = 0,
    val ordersBeingDelivered: Int = 0,
    val lowStockItems: Int = 0,
    val outOfStockItems: Int = 0,
    val driverPerformance: List<DriverPerf> = emptyList(),
)

@Serializable data class ReportDay(val date: String, val orders: Int, val productSales: String, val netProductRevenue: String, val grossProfit: String, val expenses: String)

@Serializable
data class FinancialSummary(
    val orders: Int = 0,
    val productSales: String = "0.00",
    val discounts: String = "0.00",
    val refunds: String = "0.00",
    val netProductRevenue: String = "0.00",
    val deliveryRevenue: String = "0.00",
    val taxCollected: String = "0.00",
    val cogs: String = "0.00",
    val grossProfit: String = "0.00",
    val operatingExpenses: String = "0.00",
    val operatingProfit: String = "0.00",
    val nonOperatingExpenses: String = "0.00",
    val netProfit: String = "0.00",
    val cashReceived: String = "0.00",
    val outstandingPayments: String = "0.00",
    val missingCostLines: Int = 0,
    val expensesByCategory: Map<String, String> = emptyMap(),
    val daily: List<ReportDay> = emptyList(),
    /** Server sends the calculation notes as a list of sentences. */
    val method: List<String> = emptyList(),
)

@Serializable data class InventoryValue(val value: String, val itemsWithoutCost: Int)
@Serializable data class Attention(val readyUnassigned: Int = 0, val deliveredNotCompleted: Int = 0, val failedDeliveries: Int = 0, val uncountedStockItems: Int = 0)
@Serializable data class TopProduct(val wcProductId: Int, val name: String, val imageUrl: String? = null, val quantity: Int = 0, val revenue: String = "0")
@Serializable data class MessageOrdersSummary(val count: Int = 0, val total: String = "0.00", val profit: String? = null)
@Serializable data class Dashboard(
    val operations: Operations,
    val financials: FinancialSummary? = null,
    val inventoryValue: InventoryValue? = null,
    val attention: Attention? = null,
    val topProducts: List<TopProduct> = emptyList(),
    val messageOrders: MessageOrdersSummary? = null,
)

@Serializable data class DeviceTokenRequest(val token: String)

@Serializable data class ZoneDriver(val id: Int, val name: String, val isPrimary: Boolean = false, val employmentStatus: String = "ACTIVE")
@Serializable
data class Zone(
    val id: Int,
    val name: String,
    val isActive: Boolean = true,
    val postcodePrefixes: List<String> = emptyList(),
    val cities: List<String> = emptyList(),
    val drivers: List<ZoneDriver> = emptyList(),
    val readyDeliveries: Int = 0,
)
@Serializable data class ZoneList(val items: List<Zone>, val unmatchedReadyDeliveries: Int = 0)
@Serializable data class ZoneRequest(val name: String? = null, val postcodePrefixes: List<String>? = null, val cities: List<String>? = null, val isActive: Boolean? = null)
@Serializable data class ZoneDriverLink(val driverId: Int, val isPrimary: Boolean = false)
@Serializable data class ZoneDriversRequest(val drivers: List<ZoneDriverLink>)
@Serializable data class ZoneMatch(val zoneId: Int? = null, val zone: String? = null, val reason: String)

@Serializable data class CreateUserRequest(val email: String?, val displayName: String, val phone: String? = null, val temporaryPassword: String, val roles: List<String>, val username: String? = null)
@Serializable data class UpdateUserRequest(val displayName: String? = null, val username: String? = null, val status: String? = null, val roles: List<String>? = null)
@Serializable data class StaffUser(val id: Int, val email: String, val username: String? = null, val displayName: String, val phone: String? = null, val status: String, val lastLoginAt: String? = null, val roles: List<String> = emptyList())
@Serializable data class StaffUserPage(val items: List<StaffUser>, val total: Int = 0)
@Serializable data class CreateDriverRequest(val name: String, val phone: String? = null, val email: String? = null, val userId: Int? = null, val zoneIds: List<Int> = emptyList(), val whatsapp: String? = null, val cities: List<String> = emptyList())
@Serializable data class UpdateDriverRequest(val employmentStatus: String? = null, val phone: String? = null, val name: String? = null, val zoneIds: List<Int>? = null, val whatsapp: String? = null, val cities: List<String>? = null, val shareStockWith: Int? = null, val shareMode: String? = null)
@Serializable data class WebsiteCityDriver(val id: Int, val name: String, val isPrimary: Boolean = false)
@Serializable data class WebsiteCity(val city: String, val extra: Boolean = false, val zoneId: Int? = null, val drivers: List<WebsiteCityDriver> = emptyList(), val readyDeliveries: Int = 0)
@Serializable data class WebsiteRegion(val region: String, val cities: List<WebsiteCity>)
@Serializable data class WebsiteCities(val regions: List<WebsiteRegion>, val source: String = "built-in", val fetchedAt: String? = null, val otherZoneIds: List<Int> = emptyList(), val unmatchedReadyDeliveries: Int = 0)
@Serializable data class CitySyncResult(val ok: Boolean, val created: List<String> = emptyList(), val error: String? = null, val cities: Int = 0)
@Serializable data class IdOnly(val id: Int)
@Serializable data class ResyncRequest(val days: Int = 7)
@Serializable data class ResyncError(val error: String, val createdAt: String? = null)
@Serializable data class ResyncResult(val pulled: Int = 0, val failed: Int = 0, val days: Int = 7, val errors: List<ResyncError> = emptyList())

@Serializable data class SettlementProfit(
    val netProductRevenue: String,
    val deliveryRevenue: String,
    val taxCollected: String,
    val cogs: String,
    val grossProfit: String,
    val driverCost: String,
    val contribution: String,
    val missingCostLines: Int = 0,
)
@Serializable data class SettlementStock(val name: String, val quantitySold: Int, val onHandNow: Int? = null, val alert: String? = null)
@Serializable data class SettlementPayment(val status: String, val expected: String, val received: String)
@Serializable data class Settlement(
    val deliveryJobId: Int,
    val orderId: Int,
    val orderNumber: String,
    val status: String,
    val deliveredAt: String? = null,
    val driver: DriverRef? = null,
    val zone: String? = null,
    val paymentMethod: String? = null,
    val payment: SettlementPayment? = null,
    val orderTotal: String,
    val profit: SettlementProfit? = null,
    val stock: List<SettlementStock> = emptyList(),
)
@Serializable data class SettlementRow(
    val deliveryJobId: Int,
    val orderId: Int,
    val orderNumber: String,
    val deliveredAt: String? = null,
    val driver: String? = null,
    val zone: String? = null,
    val orderTotal: String,
    val grossProfit: String? = null,
    val cogs: String? = null,
    val missingCostLines: Int = 0,
)

/** Generic rows for secondary admin lists (customers, expenses, suppliers, users, sync). */
typealias JsonPage = Page<JsonObject>

@Serializable
data class AppRelease(
    val available: Boolean = false,
    val versionCode: Int = 0,
    val versionName: String = "",
    val sha256: String = "",
    val size: Long = 0,
    val notes: String = "",
    val notesVi: String = "",
)

@Serializable data class PushTestResult(val configured: Boolean = false, val devices: Int = 0, val sent: Int = 0, val errors: List<String> = emptyList())

// ── Stock by product (grams / ounces for weight products, pieces otherwise) ──
@Serializable data class StockOverview(val summary: StockSummary, val website: WebsiteStockInfo, val products: List<StockProduct> = emptyList())
@Serializable data class StockSummary(val products: Int = 0, val uncounted: Int = 0, val low: Int = 0, val out: Int = 0, val stockValue: String? = null)
@Serializable data class WebsiteStockInfo(val writeEnabled: Boolean = false, val autoWebsiteStock: Boolean = false)
@Serializable
data class StockProduct(
    val wcProductId: Int,
    val name: String,
    val imageUrl: String? = null,
    val price: String? = null,
    val kind: String = "PIECES",
    val websiteStatus: String? = null,
    val stocks: List<StockBlock> = emptyList(),
    val variations: List<StockVariation> = emptyList(),
)
@Serializable
data class StockBlock(
    val itemId: Int,
    val label: String,
    val unit: String,
    val counted: Boolean,
    val onHand: String,
    val reserved: String = "0",
    val available: String,
    val onHandOz: String? = null,
    val lowStockThreshold: String,
    val alert: String? = null,
    val costPerUnit: String? = null,
    val costPerOz: String? = null,
    val stockValue: String? = null,
)
@Serializable data class StockVariation(val wcVariationId: Int, val itemId: Int? = null, val option: String, val price: String? = null, val grams: Double? = null, val websiteStatus: String? = null, val piecesLeft: Int? = null)
@Serializable data class StockAdjustRequest(val amount: Double, val unit: String, val direction: String, val note: String? = null)
@Serializable data class StockAmountRequest(val amount: Double, val unit: String, val costPerUnit: String? = null, val note: String? = null)
@Serializable data class StockSettingsRequest(val autoWebsiteStock: Boolean)
@Serializable data class StockSettingsResult(val autoWebsiteStock: Boolean, val writeEnabled: Boolean, val queued: Int = 0)
@Serializable data class QueuedResult(val queued: Int = 0)

// Orders taken by text message / WhatsApp / phone (not on the website). Stock is deducted when saved.
@Serializable data class ManualSaleLineRequest(val wcProductId: Int, val wcVariationId: Int = 0, val quantity: Int = 1, val grams: Double? = null, val lineTotal: String? = null)
@Serializable data class ManualSaleRequest(
    val channel: String? = null,
    val customerName: String? = null,
    val customerPhone: String? = null,
    val address: String? = null,
    val note: String? = null,
    val lines: List<ManualSaleLineRequest>,
    val total: String? = null,
    val driverId: Int? = null,
    val paymentMethod: String? = null,
    /** The driver delivers it later: stock comes off when it is marked delivered. */
    val deliverLater: Boolean = false,
)
@Serializable data class ManualSaleLine(val name: String, val quantity: Int = 1, val grams: String? = null, val lineTotal: String, val stockUsed: String = "")
@Serializable data class ManualSale(
    val id: Int,
    val number: String,
    val status: String,
    val channel: String? = null,
    val customerName: String? = null,
    val customerPhone: String? = null,
    val address: String? = null,
    val note: String? = null,
    val createdAt: String,
    val voidReason: String? = null,
    val total: String,
    val cost: String? = null,
    val profit: String? = null,
    val lines: List<ManualSaleLine> = emptyList(),
    val customerBlocked: Boolean = false,
    val driverId: Int? = null,
    val paymentMethod: String? = null,
    val deliveredAt: String? = null,
    /** What came off which stock (after delivery). */
    val stockSummary: String? = null,
)
@Serializable data class ManualSaleSummary(val count: Int = 0, val today: Int = 0, val waiting: Int = 0, val total: String? = null, val profit: String? = null)
@Serializable data class ManualSaleList(val summary: ManualSaleSummary = ManualSaleSummary(), val items: List<ManualSale> = emptyList())
@Serializable data class VoidRequest(val reason: String)

// Customers (owner view). Drivers never get these.
@Serializable data class CustomerRow(
    val id: Int,
    val wcCustomerId: Int? = null,
    val displayName: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val city: String? = null,
    val points: Int? = null,
    val bonusCount: Int = 0,
    val bonusLastAt: String? = null,
    val registeredAt: String? = null,
    val orderCount: Int = 0,
    val totalSpent: String = "0",
    val firstOrderAt: String? = null,
    val lastOrderAt: String? = null,
    val blockedAt: String? = null,
    val blockedReason: String? = null,
)
@Serializable data class CityCount(val city: String, val count: Int = 0)
@Serializable data class CityList(val cities: List<CityCount> = emptyList())
@Serializable data class BonusEntry(val date: String? = null, val points: Int = 1000)
/** The website's "1,000 points after every 7 completed orders" bonus. */
@Serializable data class BonusInfo(val count: Int = 0, val points: Int = 0, val lastAt: String? = null, val history: List<BonusEntry> = emptyList(), val completedOrders: Int = 0, val progress: Int = 0, val every: Int = 7, val ready: Boolean = false)
@Serializable data class ReviewDeleteResult(val deleted: Boolean = false, val rejected: Boolean = false, val wcOrderId: Int? = null)
@Serializable data class BlockRequest(val reason: String)
@Serializable data class BlockResult(val id: Int, val blockedAt: String? = null, val blockedReason: String? = null)
@Serializable data class CustomerBlockFlag(val customerId: Int, val reason: String? = null)
@Serializable data class CustomerOrder(val id: Int, val wcOrderNumber: String, val status: String, val total: String, val dateCreated: String)
@Serializable data class CustomerNoteItem(val id: Int, val body: String, val createdAt: String)
@Serializable data class CustomerProfile(
    val id: Int,
    val wcCustomerId: Int? = null,
    val displayName: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val city: String? = null,
    val points: Int? = null,
    val registeredAt: String? = null,
    val orderCount: Int = 0,
    val totalSpent: String = "0",
    val firstOrderAt: String? = null,
    val lastOrderAt: String? = null,
    val blockedAt: String? = null,
    val blockedReason: String? = null,
    val averageOrderValue: String = "0.00",
    val ordersPer30Days: String? = null,
    val isReturning: Boolean = false,
    val isInactive: Boolean = false,
    val addressHistory: List<kotlinx.serialization.json.JsonElement?> = emptyList(),
    val orders: List<CustomerOrder> = emptyList(),
    val notes: List<CustomerNoteItem> = emptyList(),
)
@Serializable data class WebAddress(val name: String? = null, val phone: String? = null, val email: String? = null, val address: String? = null)
@Serializable data class WebAccount(val username: String? = null, val email: String? = null, val registeredAt: String? = null, val billing: WebAddress = WebAddress(), val shipping: WebAddress = WebAddress(), val isPayingCustomer: Boolean = false)
@Serializable data class PointsEntry(val type: String, val points: Int, val date: String? = null, val orderId: Int? = null, val wcOrderId: Int? = null, val orderNumber: String? = null, val reason: String? = null)
@Serializable data class CustomerReview(val id: Int, val commentId: Int? = null, val wcOrderId: Int? = null, val product: String? = null, val productId: Int? = null, val rating: Int? = null, val review: String = "", val date: String? = null, val status: String? = null, val verified: Boolean = false, val orderNumber: String? = null)
@Serializable data class CustomerWebsite(
    val account: WebAccount? = null,
    val points: Int? = null,
    val bonus: BonusInfo? = null,
    val pointsHistory: List<PointsEntry> = emptyList(),
    val reviews: List<CustomerReview> = emptyList(),
    val earned: Int = 0,
    val spent: Int = 0,
    val pendingTotal: Int = 0,
    val pending: List<PendingPoints> = emptyList(),
    val onHold: Int = 0,
    val orders: List<LoyaltyOrder> = emptyList(),
)
@Serializable data class CustomerNoteRequest(val body: String)
@Serializable data class WebStatusRequest(val wcProductId: Int, val wcVariationId: Int? = null, val status: String)
@Serializable data class WebStatusResult(val status: String, val done: Int = 0, val pending: Int = 0)

@Serializable data class DriverDeleteResult(val ok: Boolean = true, val archived: Boolean = false)
@Serializable data class ExtraCityRequest(val city: String, val region: String)
@Serializable data class OkResult(val ok: Boolean = true)
@Serializable data class ManualLookupLine(val wcProductId: Int, val wcVariationId: Int = 0, val name: String, val quantity: Int = 1, val grams: String? = null, val lineTotal: String)
@Serializable data class ManualLookupOrder(val number: String, val createdAt: String, val lines: List<ManualLookupLine> = emptyList())
@Serializable data class ManualLookupBlock(val reason: String? = null)
@Serializable data class ManualCustomerLookup(
    val found: Boolean = false,
    val name: String? = null,
    val address: String? = null,
    val city: String? = null,
    val customerId: Int? = null,
    val websiteOrders: Int = 0,
    val messageOrders: Int = 0,
    val blocked: ManualLookupBlock? = null,
    val lastOrder: ManualLookupOrder? = null,
)

// Driver stock sheets (each driver's own inventory in packs per product and size) and shifts (orders done, cash and
// e-Transfer to settle).
@Serializable data class ShiftOrder(val kind: String, val id: Int, val number: String, val customer: String? = null, val total: String, val pay: String, val payLabel: String? = null, val at: String, val outcome: String)
@Serializable data class ShiftTotals(
    val from: String,
    val to: String,
    val delivered: Int = 0,
    val websiteDelivered: Int = 0,
    val phoneDelivered: Int = 0,
    val failed: Int = 0,
    val cash: String = "0.00",
    val emt: String = "0.00",
    val other: String = "0.00",
    val total: String = "0.00",
    val orders: List<ShiftOrder> = emptyList(),
)
@Serializable data class DriverShiftRow(
    val driverId: Int,
    val name: String,
    val employmentStatus: String = "ACTIVE",
    val from: String,
    val delivered: Int = 0,
    val failed: Int = 0,
    val cash: String = "0.00",
    val emt: String = "0.00",
    val other: String = "0.00",
    val stockPacks: Int = 0,
)
@Serializable data class DriverShiftRows(val items: List<DriverShiftRow> = emptyList())
@Serializable data class ClosedShift(
    val id: Int,
    val startedAt: String,
    val closedAt: String,
    val delivered: Int = 0,
    val failed: Int = 0,
    val cash: String = "0.00",
    val emt: String = "0.00",
    val other: String = "0.00",
    val cashReceived: String? = null,
    val cashDifference: String? = null,
    val note: String? = null,
)
@Serializable data class ShiftDriver(val id: Int, val name: String)
@Serializable data class DriverShiftDetail(val driver: ShiftDriver, val current: ShiftTotals, val history: List<ClosedShift> = emptyList())
@Serializable data class MyShift(val current: ShiftTotals)
@Serializable data class CloseShiftRequest(val cashReceived: String? = null, val note: String? = null)

@Serializable data class SheetCell(val wcVariationId: Int, val option: String, val onSheet: Boolean = false, val qty: Int? = null, val forOrders: Int = 0, val price: String? = null)
@Serializable data class SheetRow(val wcProductId: Int, val name: String, val imageUrl: String? = null, val cells: List<SheetCell> = emptyList(), val total: Int = 0)
@Serializable data class SheetSection(val title: String, val columns: List<String> = emptyList(), val rows: List<SheetRow> = emptyList())
@Serializable data class SheetTotals(val packs: Int = 0, val products: Int = 0, val low: Int = 0)
@Serializable data class SheetMove(val id: Int, val type: String, val delta: Int, val product: String, val size: String = "", val note: String? = null, val at: String)
@Serializable data class SharePartner(val id: Int, val name: String, val holderId: Int = 0, val packs: Int = 0)
/** NONE = own stock; MERGED = one stock for both; SEPARATE = each keeps their own, shown side by side. */
@Serializable data class StockShare(val mode: String = "NONE", val partners: List<SharePartner> = emptyList())
@Serializable data class DriverSheet(
    val driver: ShiftDriver,
    val holder: ShiftDriver,
    val team: List<ShiftDriver> = emptyList(),
    val share: StockShare = StockShare(),
    val totals: SheetTotals = SheetTotals(),
    val updatedAt: String? = null,
    val googleSheet: GoogleSheetLink? = null,
    val sections: List<SheetSection> = emptyList(),
    val recent: List<SheetMove> = emptyList(),
)
@Serializable data class GoogleSheetLink(val url: String, val checkedAt: String? = null, val changedAt: String? = null, val error: String? = null, val unmatched: List<SheetUnmatched> = emptyList(), val undoAt: String? = null)
@Serializable data class SheetSyncInfo(val checkedAt: String? = null, val changedAt: String? = null, val error: String? = null, val undoAt: String? = null)
@Serializable data class HolderLine(val section: String = "", val wcProductId: Int = 0, val wcVariationId: Int = 0, val name: String, val size: String = "", val qty: Int = 0, val forOrders: Int = 0)
@Serializable data class HolderStock(val holderId: Int, val group: Int? = null, val share: StockShare = StockShare(), val team: List<ShiftDriver> = emptyList(), val totals: SheetTotals = SheetTotals(), val googleSheet: SheetSyncInfo? = null, val lines: List<HolderLine> = emptyList())
@Serializable data class ReportRun(val at: String = "", val from: String = "", val to: String = "", val sentTo: String? = null, val files: Int = 0, val error: String? = null, val scheduled: Boolean = false)
@Serializable data class DriverReportStatus(val emailConfigured: Boolean = false, val to: String = "", val time: String = "21:30", val timeZone: String = "America/Toronto", val lastNightly: ReportRun? = null, val latest: ReportRun? = null)
@Serializable data class DriversStock(val holders: List<HolderStock> = emptyList())
@Serializable data class SheetSyncAll(val results: List<GoogleSheetResult> = emptyList(), val holders: List<HolderStock> = emptyList())
@Serializable data class OrderAddressRequest(val address1: String, val address2: String? = null, val city: String, val postcode: String? = null, val phone: String? = null)
@Serializable data class OrderAddressResult(
    val zone: String? = null,
    val zoneChanged: Boolean = false,
    val jobId: Int? = null,
    val jobStatus: String? = null,
    val driver: DriverRef? = null,
    val suggestedDriver: DriverRef? = null,
    val canReassign: Boolean = false,
)
@Serializable data class GoogleSheetLinkRequest(val url: String? = null)
@Serializable data class GoogleSheetResult(val status: String, val changed: Int = 0, val lines: Int = 0, val unmatched: Int = 0, val error: String? = null)
@Serializable data class GoogleSheetResponse(val result: GoogleSheetResult? = null, val sheet: DriverSheet)
@Serializable data class SheetAdjust(val wcProductId: Int, val wcVariationId: Int, val delta: Int)
@Serializable data class SheetSet(val wcProductId: Int, val wcVariationId: Int, val quantity: Int)
@Serializable data class SheetAddLine(val wcVariationId: Int, val quantity: Int)
@Serializable data class SheetAdd(val wcProductId: Int, val lines: List<SheetAddLine>)
@Serializable data class SheetRemove(val wcProductId: Int, val wcVariationId: Int? = null)
@Serializable data class SheetImportRequest(val fileBase64: String, val apply: Boolean = false, val replace: Boolean = false)
@Serializable data class SheetImportLine(val wcProductId: Int, val wcVariationId: Int, val productName: String, val option: String = "", val quantity: Int, val current: Int = 0, val from: List<String> = emptyList())
@Serializable data class SheetUnmatched(val product: String, val size: String, val value: String, val reason: String)
@Serializable data class SheetCustomLine(val name: String, val size: String = "", val quantity: Int = 0)
@Serializable data class SheetImportResult(val sheets: List<String> = emptyList(), val matched: List<SheetImportLine> = emptyList(), val custom: List<SheetCustomLine> = emptyList(), val unmatched: List<SheetUnmatched> = emptyList(), val applied: Boolean = false)
@Serializable data class CatalogSize(val wcVariationId: Int, val option: String)
@Serializable data class CatalogProduct(val wcProductId: Int, val name: String, val section: String, val imageUrl: String? = null, val sizes: List<CatalogSize> = emptyList())

@Serializable data class CrashReport(val version: String, val device: String, val screen: String, val at: String, val trace: String)

@Serializable data class DriverContact(val id: Int, val name: String, val phone: String? = null, val whatsapp: String? = null)
@Serializable data class DriverMessage(
    val driver: DriverContact? = null,
    val text: String = "",
    val customerNote: String? = null,
    val orderNumber: String? = null,
    val customer: CustomerContact? = null,
    val customerText: String = "",
)
@Serializable data class CustomerContact(val name: String? = null, val phone: String? = null)

// Order reviews as the website has them (approved on the website, +5 points there).
@Serializable data class OrderReviewLine(val product: String = "", val rating: Int? = null, val text: String = "")
@Serializable data class OrderReviewItem(
    val wcOrderId: Int,
    val orderNumber: String,
    val orderId: Int? = null,
    val customerId: Int? = null,
    val customer: String? = null,
    val email: String? = null,
    val status: String = "pending",
    val at: String? = null,
    val points: Int = 0,
    val items: List<OrderReviewLine> = emptyList(),
)
@Serializable data class ReviewActionResult(val wcOrderId: Int = 0, val status: String = "", val points: Int = 0, val already: Boolean = false)
@Serializable data class ReviewList(val pending: Int = 0, val reviewPoints: Int = 5, val manageUrl: String? = null, val reviews: List<OrderReviewItem> = emptyList())
@Serializable data class PendingPoints(val kind: String = "order", val label: String = "", val points: Int = 0, val wcOrderId: Int = 0, val orderId: Int? = null)
@Serializable data class LoyaltyReview(val status: String = "", val at: String? = null, val items: List<OrderReviewLine> = emptyList())
@Serializable data class LoyaltyOrder(
    val wcOrderId: Int,
    val number: String,
    val status: String,
    val total: String = "0",
    val date: String? = null,
    val pointsEarned: Int? = null,
    val pointsSpent: Int? = null,
    val pointsDiscount: String? = null,
    val pointsPending: Int? = null,
    val review: LoyaltyReview? = null,
    val orderId: Int? = null,
)

// Daily report (one main stock, 2026-12-17).
@Serializable data class DailyOrder(val at: String = "", val ref: String = "", val customer: String = "", val items: String = "", val total: String = "0", val pay: String = "", val outcome: String = "")
@Serializable data class DailyDriver(val driverId: Int, val name: String, val delivered: Int = 0, val website: Int = 0, val phone: Int = 0, val failed: Int = 0, val cash: String = "0", val emt: String = "0", val other: String = "0", val total: String = "0", val orders: List<DailyOrder> = emptyList(), val items: List<DailyProduct> = emptyList())
@Serializable data class DailyTotals(val delivered: Int = 0, val failed: Int = 0, val cash: String = "0", val emt: String = "0", val other: String = "0", val total: String = "0")
@Serializable data class DailyStockSum(val counted: Int = 0, val low: Int = 0, val out: Int = 0)
@Serializable data class DailyRun(val at: String = "", val date: String = "", val sentTo: String? = null, val error: String? = null, val scheduled: Boolean = false)
@Serializable data class DailyEmail(val configured: Boolean = false, val to: String = "", val time: String = "21:30", val reminderTime: String = "21:15", val last: DailyRun? = null)
@Serializable data class DailyProduct(val product: String, val qty: Int = 0)
/** One stock line for the day: grams (unit "g") or pieces; start, received, adjusted, delivered, end (left). */
@Serializable data class DailyStockRow(val itemId: Int, val product: String, val size: String = "", val unit: String = "pcs", val start: Double = 0.0, val received: Double = 0.0, val adjusted: Double = 0.0, val delivered: Double = 0.0, val end: Double = 0.0, val reserved: Double = 0.0, val status: String = "OK")
@Serializable data class DailyReport(val date: String, val from: String = "", val to: String = "", val drivers: List<DailyDriver> = emptyList(), val totals: DailyTotals = DailyTotals(), val products: List<DailyProduct> = emptyList(), val stock: DailyStockSum = DailyStockSum(), val stockRows: List<DailyStockRow> = emptyList(), val email: DailyEmail = DailyEmail())
/** The Dashboard's daily report: kept from the nightly run or the last "Update now". */
@Serializable data class DailySnapshot(val date: String, val builtAt: String = "", val scheduled: Boolean = false, val today: String = "", val time: String = "22:00", val drivers: List<DailyDriver> = emptyList(), val totals: DailyTotals = DailyTotals(), val products: List<DailyProduct> = emptyList(), val stock: DailyStockSum = DailyStockSum(), val stockRows: List<DailyStockRow> = emptyList())
@Serializable data class DateRequest(val date: String? = null)
@Serializable data class StockImportRequest(val fileBase64: String, val apply: Boolean = false)
@Serializable data class StockImportLine(val row: Int = 0, val itemId: Int, val product: String = "", val size: String = "", val unit: String = "", val now: String = "", val action: String = "count", val amount: Double = 0.0, val result: String = "", val detail: String = "")
// Stock laid out like the drivers' sheets: categories, products as rows, sizes as columns (packs).
@Serializable data class GridCell(val wcVariationId: Int? = null, val column: String, val now: Int? = null, val onSite: Boolean = true)
@Serializable data class GridRow(val wcProductId: Int, val name: String, val pool: String? = null, val now: String? = null, val counted: Boolean = false, val cells: List<GridCell> = emptyList())
@Serializable data class GridSection(val title: String, val columns: List<String> = emptyList(), val rows: List<GridRow> = emptyList())
@Serializable data class StockGrid(val sections: List<GridSection> = emptyList())
@Serializable data class GridEntry(val wcProductId: Int, val column: String, val qty: Int)
@Serializable data class GridRequest(val mode: String, val entries: List<GridEntry>, val apply: Boolean = false)
@Serializable data class OrdersAttention(val waitingForDriver: Int = 0, val phoneWaiting: Int = 0, val total: Int = 0, val latestAt: String? = null, val deliveredNotCompleted: Int = 0, val openOrders: Int = 0, val phoneOpen: Int = 0)
@Serializable data class StockImportError(val row: Int, val text: String)
@Serializable data class StockImportResult(val applied: Boolean = false, val lines: List<StockImportLine> = emptyList(), val errors: List<StockImportError> = emptyList())

// 0.6.6: undo a Google Sheet read, swap an item on an order, complete every delivered order.
@Serializable data class SheetUndoResult(val undone: Int = 0, val at: String? = null, val sheet: DriverSheet)
@Serializable data class SwapItemRequest(val wcLineItemId: Int, val wcProductId: Int, val wcVariationId: Int, val quantity: Int)
@Serializable data class SwapItemResult(val text: String = "")
@Serializable data class CompleteAllResult(val completed: Int = 0, val failed: Int = 0, val orders: List<String> = emptyList(), val retrying: List<String> = emptyList(), val skipped: Int = 0)
@Serializable data class CompleteManyRequest(val orderIds: List<Int>)
