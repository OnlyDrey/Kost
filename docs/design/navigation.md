# Navigation and workflow map

Keep the number of primary destinations small and consistent on mobile/desktop. Desktop submenus start closed. The leading icon and label navigate directly; only the independent trailing chevron opens a submenu without changing the route or its filters. At most one submenu is open, and navigation, outside interaction, Escape or sidebar collapse dismisses it. Destinations with one accessible view have no submenu or redundant page tabs.

| Primary | Subsections |
| --- | --- |
| Dashboard / Home | personal dashboard, selectable widgets + filtered deep links |
| Month | Overview, Expenses, Contributions, Settlement |
| Expenses | Expense register, Recurring templates, Subscriptions, Allocation rules |
| Income | Salary overview, Allocation basis (only permitted details) |
| Loans & debt | Loans, Credit cards, Private loans (Lent out/Borrowed), Refinancing, Debt development |
| Settlements | Overview (contributions alongside settlement balance and recorded settlements) |
| Reports | Monthly/annual reports, Forecasts and saved configurations |
| History | Central change history; search by subject and values, filter by event, actor and object type (permission-scoped) |
| Settings | Household & access, Registers (Administrator and Group Manager); System and data (Administrator only) |
| Registers | Categories, Vendors, Payment methods (independent cards on wide desktop; themed selector on compact screens) |

Personal profile is a separate account destination, accessed from the avatar/name/translated role at the bottom of More and the desktop sidebar. The profile contains personal details, salary, security, theme, accent and language. Currency symbol and IANA time zone are household system settings, not personal preferences. The Kost logo always opens Home. Legacy history destinations resolve to the central history page.

Mobile bottom bar: Home, Month, New (+), Expenses, More. More exposes the remaining destinations with separate navigation and temporary submenu toggles for multi-view destinations; notifications are in the global header; no duplicate scope controls. Desktop sidebar collapse and explicitly opened submenus. Global upper header scope (My finances, household, authorized groups), period YYYY-MM and chevron, search top, quick theme. Global + contextual menu (expense, contribution, payment, or relevant module action): centered in mobile bottom navigation, floating lower-right desktop button with an anchored quick panel and anchored subsequent selection/form steps. Expense detail overflow actions open in a small popover immediately above the ellipsis control without replacing the detail panel. Filtered links preserve scope/period. Route hierarchy planned, stable IDs for dynamic object links not names; routes and browser history must support previous view and refresh. Default active period. Closed periods read-only barring authorized special correction workflow. Private and household aggregates are visible only as authorized. Use direct labels and avoid hidden navigation.
