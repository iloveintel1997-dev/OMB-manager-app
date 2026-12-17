package com.omybuds.manager.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.omybuds.manager.AppContainer
import com.omybuds.manager.data.api.Me
import com.omybuds.manager.data.api.OmbApi
import com.omybuds.manager.data.auth.Session
import com.omybuds.manager.data.sync.DeliveryRepository
import com.omybuds.manager.data.auth.Perm
import com.omybuds.manager.data.auth.SessionState
import com.omybuds.manager.data.auth.can
import com.omybuds.manager.data.auth.isDriverOnly
import com.omybuds.manager.ui.screens.AccountScreen
import com.omybuds.manager.ui.screens.DashboardScreen
import com.omybuds.manager.ui.screens.DeliveredOrdersScreen
import com.omybuds.manager.ui.screens.DeliveriesScreen
import com.omybuds.manager.ui.screens.DriverDeliveryScreen
import com.omybuds.manager.ui.screens.DriverHome
import com.omybuds.manager.ui.screens.FinancialScreen
import com.omybuds.manager.ui.screens.InventoryScreen
import com.omybuds.manager.ui.screens.JsonListScreen
import com.omybuds.manager.ui.screens.LoginScreen
import com.omybuds.manager.ui.screens.MORE_ENTRIES
import com.omybuds.manager.ui.screens.MoreScreen
import com.omybuds.manager.ui.screens.OrderDetailScreen
import com.omybuds.manager.ui.screens.OrdersScreen
import com.omybuds.manager.ui.screens.SyncStatusScreen
import kotlinx.coroutines.launch
import com.omybuds.manager.ui.i18n.t as tr

data class Tab(val route: String, val label: String, val icon: ImageVector, val permission: String?)

val STAFF_TABS = listOf(
    Tab("dashboard", "Dashboard", Icons.Filled.Dashboard, Perm.DASHBOARD_VIEW),
    Tab("orders", "Orders", Icons.Filled.ReceiptLong, Perm.ORDERS_READ),
    Tab("deliveries", "Drivers", Icons.Filled.LocalShipping, Perm.DRIVERS_READ),
    Tab("customers", "Customers", Icons.Filled.People, Perm.CUSTOMERS_READ),
    Tab("inventory", "Inventory", Icons.Filled.Inventory2, Perm.INVENTORY_READ),
    Tab("more", "More", Icons.Filled.Menu, null),
)

fun visibleTabs(me: Me) = STAFF_TABS.filter { it.permission == null || me.can(it.permission) }

@Composable
fun OmbRoot(container: AppContainer) = OmbRoot(AppDeps(container.api, container.session, container.deliveries))

/** What the UI needs; lets tests pass fakes without the Android Keystore. */
data class AppDeps(val api: OmbApi, val session: Session, val deliveries: DeliveryRepository)

@Composable
fun OmbRoot(deps: AppDeps) {
    when (val s = deps.session.state.collectAsState().value) {
        SessionState.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        SessionState.SignedOut -> LoginScreen(deps.session)
        is SessionState.SignedIn -> {
            androidx.compose.runtime.LaunchedEffect(Unit) { com.omybuds.manager.util.CrashReporter.sendPending(deps.api) }
            if (s.me.isDriverOnly) DriverApp(deps, s.me) else StaffApp(deps, s.me)
            com.omybuds.manager.ui.screens.AppUpdatePrompt(deps.api)
            com.omybuds.manager.ui.screens.WhatsNewPrompt()
        }
    }
}

private fun titleFor(route: String?): String = when {
    route == null -> "Omybuds"
    route.startsWith("order/") -> tr("Order")
    route.startsWith("driverdetail/") -> tr("Driver")
    route.startsWith("driver/") -> tr("Delivery")
    route.startsWith("customer/") -> tr("Customer")
    route == "stockupdate" -> tr("Update stock")
    route == "stockhelp" -> tr("How to use Inventory")
    else -> (STAFF_TABS.firstOrNull { it.route == route }?.label ?: MORE_ENTRIES.firstOrNull { it.route == route }?.label)?.let { tr(it) } ?: "Omybuds"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Shell(nav: NavHostController, tabs: List<Tab>, actions: @Composable () -> Unit = {}, badges: Map<String, Int> = emptyMap(), content: @Composable (Modifier) -> Unit) {
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route
    com.omybuds.manager.util.CrashReporter.screen = route ?: ""
    val isTop = tabs.any { it.route == route }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(titleFor(route?.substringBefore("/{")?.let { if (route.contains("{")) "$it/" else it })) },
                navigationIcon = { if (!isTop && nav.previousBackStackEntry != null) IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
                actions = { com.omybuds.manager.ui.screens.GuideButton(route); actions() },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color(0xFF0F3D2E), titleContentColor = Color.White, navigationIconContentColor = Color.White, actionIconContentColor = Color.White),
            )
        },
        bottomBar = {
            if (tabs.size > 1) NavigationBar {
                tabs.forEach { t ->
                    NavigationBarItem(
                        selected = route == t.route,
                        // A tab always opens at its start (list at the top, filters cleared), also when tapped again: nothing is kept
                        // from the last visit (Paul, 0.4.3).
                        onClick = { nav.navigate(t.route) { popUpTo(nav.graph.startDestinationId) { inclusive = t.route == tabs.first().route } } },
                        icon = {
                            val n = badges[t.route] ?: 0
                            // Red dot with the count: orders waiting for a driver (Paul, 2026-12-17).
                            if (n > 0) androidx.compose.material3.BadgedBox(badge = { androidx.compose.material3.Badge { Text(if (n > 99) "99+" else n.toString()) } }) { Icon(t.icon, contentDescription = tr(t.label)) }
                            else Icon(t.icon, contentDescription = tr(t.label))
                        },
                        label = { Text(tr(t.label), maxLines = 1, softWrap = false, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, style = androidx.compose.material3.MaterialTheme.typography.labelSmall) },
                    )
                }
            }
        },
    ) { padding -> content(Modifier.padding(padding)) }
}

@Composable
private fun StaffApp(c: AppDeps, me: Me) {
    val nav = rememberNavController()
    val tabs = visibleTabs(me)
    // A tapped notification opens its order.
    val link by com.omybuds.manager.data.push.Push.pendingLink.collectAsState()
    androidx.compose.runtime.LaunchedEffect(link) {
        val id = link?.orderId ?: return@LaunchedEffect
        com.omybuds.manager.data.push.Push.pendingLink.value = null
        runCatching { nav.navigate("order/$id") { launchSingleTop = true } }
    }
    // Orders waiting for a driver: refreshed every minute and whenever the screen changes.
    val waitingState = androidx.compose.runtime.remember { androidx.compose.runtime.mutableIntStateOf(0) }
    val current by nav.currentBackStackEntryAsState()
    if (me.can(Perm.ORDERS_READ)) androidx.compose.runtime.LaunchedEffect(current?.destination?.route) {
        while (true) {
            runCatching { c.api.ordersAttention() }.onSuccess { waitingState.intValue = it.total }
            kotlinx.coroutines.delay(60_000)
        }
    }
    Shell(nav, tabs, badges = mapOf("orders" to waitingState.intValue)) { mod ->
        NavHost(nav, startDestination = tabs.first().route, modifier = mod) {
            composable("dashboard") { DashboardScreen(c.api) { r -> nav.navigate(r) { launchSingleTop = true } } }
            composable("orders") { OrdersScreen(c.api, me) { nav.navigate("order/$it") } }
            composable("order/{id}", arguments = listOf(navArgument("id") { type = NavType.IntType })) { OrderDetailScreen(c.api, me, it.arguments!!.getInt("id")) }
            composable("deliveries") { DeliveriesScreen(c.api, me, onOpenDriver = { id, tab -> nav.navigate("driverdetail/$id?tab=$tab") }) { nav.navigate("order/$it") } }
            composable("driverdetail/{id}?tab={tab}", arguments = listOf(navArgument("id") { type = NavType.IntType }, navArgument("tab") { type = NavType.IntType; defaultValue = 0 })) {
                com.omybuds.manager.ui.screens.DriverDetailScreen(c.api, me, it.arguments!!.getInt("id"), it.arguments!!.getInt("tab")) { o -> nav.navigate("order/$o") }
            }
            composable("inventory") { InventoryScreen(c.api, me, onMessageOrders = { nav.navigate("manual") }, onOpenDriver = { id -> nav.navigate("driverdetail/$id?tab=0") }, onUpdateStock = { nav.navigate("stockupdate") }, onHelp = { nav.navigate("stockhelp") }) }
            composable("stockupdate") { com.omybuds.manager.ui.screens.StockUpdateScreen(c.api) { nav.popBackStack() } }
            composable("stockhelp") { com.omybuds.manager.ui.screens.StockHelpScreen() }
            composable("reviews") { com.omybuds.manager.ui.screens.ReviewsScreen(c.api, me) { nav.navigate("customer/$it") } }
            composable("more") { MoreScreen(me, c.api) { r -> nav.navigate(r) } }
            composable("customers") { com.omybuds.manager.ui.screens.CustomersScreen(c.api, onReviews = { nav.navigate("reviews") }) { nav.navigate("customer/$it") } }
            composable("customer/{id}", arguments = listOf(navArgument("id") { type = NavType.IntType })) {
                com.omybuds.manager.ui.screens.CustomerDetailScreen(c.api, me, it.arguments!!.getInt("id")) { o -> nav.navigate("order/$o") }
            }
            composable("financials") { FinancialScreen(c.api, me) }
            composable("delivered") { DeliveredOrdersScreen(c.api) { nav.navigate("order/$it") } }
            composable("expenses") {
                JsonListScreen("expenses", listOf("description" to "", "amount" to "Amount", "category" to "Category", "expenseDate" to "Date", "paymentMethod" to "Paid by")) { c.api.expenses().items }
            }
            composable("suppliers") {
                JsonListScreen("suppliers", listOf("name" to "", "contactName" to "Contact", "phone" to "Phone", "email" to "Email")) { c.api.suppliers() }
            }
            composable("users") {
                com.omybuds.manager.ui.screens.UsersScreen(c.api, me)
            }
            composable("sync") { SyncStatusScreen(c.api) }
            composable("dailyreport") { com.omybuds.manager.ui.screens.DailyReportScreen(c.api) }
            composable("manual") { com.omybuds.manager.ui.screens.ManualSalesScreen(c.api, me) }
            composable("guide") { com.omybuds.manager.ui.screens.UserGuideScreen() }
            composable("account") { AccountScreen(c.session, me, c.api) }
        }
    }
}

@Composable
private fun DriverApp(c: AppDeps, me: Me) {
    val nav = rememberNavController()
    val scope = rememberCoroutineScope()
    val link by com.omybuds.manager.data.push.Push.pendingLink.collectAsState()
    androidx.compose.runtime.LaunchedEffect(link) {
        val id = link?.deliveryJobId ?: return@LaunchedEffect
        com.omybuds.manager.data.push.Push.pendingLink.value = null
        runCatching { nav.navigate("driver/$id") { launchSingleTop = true } }
    }
    Shell(nav, listOf(Tab("driver", "Deliveries", Icons.Filled.LocalShipping, null)), actions = {
        TextButton(onClick = { nav.navigate("account") }) { Text(tr("Account"), color = Color.White) }
    }) { mod ->
        NavHost(nav, startDestination = "driver", modifier = mod) {
            composable("driver") { DriverHome(c.deliveries, c.api) { nav.navigate("driver/$it") } }
            composable("driver/{id}", arguments = listOf(navArgument("id") { type = NavType.IntType })) {
                DriverDeliveryScreen(c.deliveries, it.arguments!!.getInt("id")) { scope.launch { nav.popBackStack() } }
            }
            composable("account") { AccountScreen(c.session, me, c.api) }
            composable("guide") { com.omybuds.manager.ui.screens.UserGuideScreen(isDriver = true) }
        }
    }
}
