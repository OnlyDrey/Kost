# Navigation and workflow map

Keep the number of primary destinations small and consistent on mobile/desktop. Desktop automatically exposes the active destination’s submenu when navigating. The leading icon and label navigate, while the independent trailing chevron expands/collapses without changing the route or its filters. Other open submenus and collapsed-sidebar expansion state are preserved.

| Primary | Subsections |
| --- | --- |
| Dashboard / Home | personal dashboard, selectable widgets + filtered deep links |
| Month | Overview, Expenses, Contributions, Settlement |
| Expenses | Expense register, Recurring templates, Subscriptions, Allocation rules |
| Income | Salary overview, Salary history, Allocation basis (only permitted details) |
| Loans & debt | Loans, Credit cards, Private loans (Lent out/Borrowed), Refinancing, Debt development |
| Settlements | Overview (contributions alongside settlement balance and recorded settlements), History |
| Reports | Monthly/annual reports, Forecasts, History and saved configurations |
| Settings | Appearance, Household & access, Registers, Data & system |
| Registers | Categories, Vendors, Payment methods (independent cards on wide desktop; themed selector on compact screens) |

Personal profile is a separate account destination, accessed from the avatar/name/translated role at the bottom of More and the desktop sidebar. The Kost logo always opens Home.

Mobile bottom bar: Home, Month, New (+), Expenses, More. More exposes remaining destination hierarchy with expandable submenu items; notifications are in the global header; no duplicate scope controls. Desktop sidebar collapse and visible submenus. Global upper header scope (My finances, household, authorized groups), period YYYY-MM and chevron, search top, quick theme. Global + contextual menu (expense, contribution, payment, or relevant module action): centered in mobile bottom navigation, floating lower-right desktop button with an anchored quick panel and anchored subsequent selection/form steps. Filtered links preserve scope/period. Route hierarchy planned, stable IDs for dynamic object links not names; routes and browser history must support previous view and refresh. Default active period. Closed periods read-only barring authorized special correction workflow. Private and household aggregates are visible only as authorized. Use direct labels and avoid hidden navigation.
