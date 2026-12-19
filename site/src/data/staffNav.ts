// The staff menu (Peter, Nov 25 2026, to-do P19: "this area looks alittle clunky"): four groups instead of one line of
// 20 links. Used by components/StaffNav.astro on every counter page and by the counter home page. To add a page, add
// one line here. `min` hides a link from lower roles (the page itself still checks the PIN on every action).
// `icon` names a picture in components/DashIcon.astro and `desc` is the one line under it on the counter dashboard (Dec 5 2026).
export type NavLink = { href: string; key: string; label: string; min?: 'manager' | 'owner'; icon?: string; desc?: string };
export type NavGroup = { key: string; label: string; links: NavLink[] };

// A group with no links left (Shipping, today) isn't shown; see `visibleNav`.
export const STAFF_NAV: NavGroup[] = [
  { key: 'st.nav.g.shipping', label: 'Shipping', links: [
    // { href: '/counter/queue', key: 'st.nav.queue', label: 'Queue' }, // off the menu (Peter, Nov 25 2026); page still works
    // Drop-offs (/counter/dropoff) is off the menu (Peter, Nov 25 2026): GP Rate Pro already scans drop-offs and gives the
    // receipt. The page still works by its address; put this line back if PeterShip replaces GP Rate Pro:
    // { href: '/counter/dropoff', key: 'st.nav.dropoffs', label: 'Drop-offs' },
    // { href: '/counter/pickups', key: 'st.nav.pickups', label: 'Pickups' }, // off the menu (Peter, Nov 25 2026); page still works
    // { href: '/counter/scan', key: 'st.nav.scan', label: 'Scan a QR' }, // off the menu (Peter, Nov 25 2026); page still works
    // { href: '/counter/batch', key: 'st.nav.batch', label: 'Batch' }, // off the menu (Peter, Nov 25 2026): buys labels through PeterShip; the store uses GP Rate Pro
    // { href: '/counter/fulfillment', key: 'st.nav.fulfillment', label: 'Fulfillment' }, // off the menu (Peter, Nov 25 2026): turned off until there is shelf space for sellers' stock (to-do P21)
    // Exceptions (/counter/exceptions) is off the menu too (Peter, Nov 25 2026): it only watches labels made through
    // PeterShip, and the store makes labels in GP Rate Pro. It starts filling by itself if PeterShip makes the labels:
    // { href: '/counter/exceptions', key: 'st.nav.exceptions', label: 'Exceptions' },
    // { href: '/counter/claims', key: 'st.nav.claims', label: 'Claims' }, // off the menu (Peter, Nov 25 2026): claims on PeterShip labels; the store uses GP Rate Pro
  ] },
  { key: 'st.nav.g.mail', label: 'Mailboxes', links: [
    { href: '/counter/mailboxes', key: 'st.nav.mailboxes', label: 'Mailboxes', icon: 'mailbox', desc: 'Reservations, renewals and reminders' },
    { href: '/counter/virtual', key: 'st.nav.virtual', label: 'Virtual mail', icon: 'globe', desc: 'Renters on a virtual mailbox service' },
  ] },
  { key: 'st.nav.g.customers', label: 'Customers', links: [
    { href: '/counter/customers', key: 'st.nav.customers', label: 'Customers', icon: 'users', desc: 'Search by name, phone or email' },
    { href: '/counter/accounts', key: 'st.nav.accounts', label: 'Accounts', icon: 'briefcase', desc: 'Business customers who bill to account' },
    { href: '/counter/invoices', key: 'st.nav.invoices', label: 'Invoices', icon: 'receipt', desc: 'Carrier bills against our quotes' },
    { href: '/counter/print', key: 'st.nav.printorders', label: 'Print orders', icon: 'printer', desc: 'Approve online print orders for Gelato' },
    { href: '/counter/faxes', key: 'st.nav.faxes', label: 'Faxes', icon: 'fax', desc: 'Website faxes and walk-in faxes' }, // online faxes through Faxage (Peter, Dec 3 2026)
  ] },
  { key: 'st.nav.g.store', label: 'Store', links: [
    { href: '/counter/close', key: 'st.nav.close', label: 'End of day', icon: 'check', desc: 'Close the day and match the drawer' },
    { href: '/counter/reports', key: 'st.nav.reports', label: 'Reports', icon: 'chart', desc: 'What shipped, what it cost, what we kept' },
    { href: '/counter/rules', key: 'st.nav.prices', label: 'Prices', min: 'manager', icon: 'tag', desc: 'Shipping prices customers see' },
    { href: '/counter/margins', key: 'st.nav.margins', label: 'Margins', min: 'manager', icon: 'percent', desc: 'Print product markups' },
    { href: '/counter/marketing', key: 'st.nav.marketing', label: 'Marketing', min: 'owner', icon: 'megaphone', desc: 'The marketing warehouse: read and OK social posts' }, // Dec 19 2026
    { href: '/counter/staff', key: 'st.nav.staff', label: 'Staff', min: 'manager', icon: 'badge', desc: 'PINs, roles and the audit log' },
    { href: '/counter/settings', key: 'st.nav.settings', label: 'Settings', min: 'manager', icon: 'gear', desc: 'Website switches: print shop, faxing and more' },
    { href: '/counter/export', key: 'st.nav.export', label: 'Export', min: 'manager', icon: 'download', desc: 'Download everything as CSV or JSON' },
  ] },
];

/** The big buttons at the top of the counter dashboard (Dec 5 2026): the jobs done most at the counter. */
export const QUICK: { href: string; key: string; label: string; icon: string; dkey: string; desc: string }[] = [
  { href: '/counter/faxes#walk', key: 'st.dash.walkin', label: 'Fax for a walk-in', icon: 'fax', dkey: 'st.dash.walkin.d', desc: 'Phone number, name, the pages, then their card.' },
  { href: '/counter/mailboxes', key: 'st.nav.mailboxes', label: 'Mailboxes', icon: 'mailbox', dkey: 'st.dash.d.mailboxes', desc: 'Reservations, renewals and reminders' },
  { href: '/counter/customers', key: 'st.nav.customers', label: 'Customers', icon: 'users', dkey: 'st.dash.d.customers', desc: 'Search by name, phone or email' },
  { href: '/counter/close', key: 'st.nav.close', label: 'End of day', icon: 'check', dkey: 'st.dash.d.close', desc: 'Close the day and match the drawer' },
];
/** The i18n key of a link's one-line description: st.dash.d.<last part of its own key>. */
export const descKey = (l: NavLink) => 'st.dash.d.' + l.key.split('.').pop();

/** The groups that still have links (an empty group, like Shipping while labels come from GP Rate Pro, is hidden). */
export const visibleNav = () => STAFF_NAV.filter((g) => g.links.length > 0);
