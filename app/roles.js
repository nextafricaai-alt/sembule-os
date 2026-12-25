export const ROLES = Object.freeze({ owner: 'Owner', director: 'Director', production_lead: 'Production lead', staff: 'Crew' });
export function validRole(role) { return Object.hasOwn(ROLES, role); }
export function canViewMoney(role) { return role === 'owner' || role === 'director'; }
export function canManageAccess(role) { return role === 'owner' || role === 'director'; }
export function canManageSettings(role) { return role === 'owner'; }
export function canDeleteOperations(role) { return role === 'owner'; }
export function authorizedRole(row) { return row?.active === true && validRole(row.role) ? row.role : null; }
export const ROUTES = Object.freeze([
  { id: 'mywork', label: 'My jobs', group: 'My work', icon: 'grid', staff: true, note: 'The jobs you are on: date, call time, venue, team and kit.' },
  { id: 'mycal', label: 'My calendar', group: 'My work', icon: 'calendar', staff: true, note: 'Your assignments by day.' },
  { id: 'mykit', label: 'Kit', group: 'My work', icon: 'screen', staff: true, note: 'Equipment list and kit movements.' },
  { id: 'dashboard', label: 'Dashboard', group: 'Today', icon: 'grid', note: 'What needs you today, then money, then work.' },
  { id: 'leads', label: 'Pipeline', group: 'Win the work', icon: 'inbox', note: 'Every enquiry, from first call to a booked project.' },
  { id: 'quotes', label: 'Quotes', group: 'Win the work', icon: 'file', money: true, note: 'Clear scope. Agreed prices. Confident bookings.' },
  { id: 'clients', label: 'Clients', group: 'Win the work', icon: 'users', note: 'The people and organisations you work with.' },
  { id: 'holds', label: 'Date holds', group: 'Win the work', icon: 'calendar', note: 'Reserve dates while an enquiry is being confirmed.' },
  { id: 'board', label: 'Project board', group: 'Do the work', icon: 'grid', note: 'Every project in its stage. Move it along as the work moves.' },
  { id: 'jobs', label: 'Projects', group: 'Do the work', icon: 'clapper', note: 'Book a job, brief the client, plan the team and kit, follow the money.' },
  { id: 'calendar', label: 'Calendar', group: 'Do the work', icon: 'calendar', note: 'Make room for the work ahead.' },
  { id: 'crew', label: 'Team', group: 'Do the work', icon: 'users', note: 'The right people, ready for each project.' },
  { id: 'equipment', label: 'Equipment', group: 'Do the work', icon: 'camera', note: 'Know what is ready, reserved and out on a project.' },
  { id: 'delivery', label: 'Editing & delivery', group: 'Do the work', icon: 'send', note: 'Keep revisions and final delivery in view.' },
  { id: 'invoices', label: 'Invoices & receipts', group: 'Money', icon: 'wallet', money: true, note: 'Bill the client, record every payment, print the receipt.' },
  { id: 'expenses', label: 'Expenses', group: 'Money', icon: 'receipt', money: true, note: 'Every cost, linked to its project, so profit is real.' },
  { id: 'teampay', label: 'Pay the team', group: 'Money', icon: 'users', money: true, note: 'Everyone owed for their work, in one list.' },
  { id: 'buckets', label: 'Buckets', group: 'Money', icon: 'wallet', money: true, owner: true, note: 'Tithe first, then every shilling of profit gets a job.' },
  { id: 'hire', label: 'Equipment hire', group: 'Money', icon: 'wallet', money: true, note: 'Equipment hire terms and refundable deposits.' },
  { id: 'reports', label: 'Reports', group: 'Money', icon: 'grid', money: true, note: 'Money in, what sells, and who still owes.' },
  { id: 'reminders', label: 'Tasks', group: 'Follow up', icon: 'clock', note: 'Who to nudge today, one tap on WhatsApp.' },
  { id: 'feedback', label: 'Reviews', group: 'Follow up', icon: 'check', note: 'Ask for reviews. Thank people who send work.' },
  { id: 'website', label: 'Website editor', group: 'Manage', icon: 'screen', owner: true, note: 'Update the public Sembule Media website.' },
  { id: 'access', label: 'Team access', group: 'Manage', icon: 'users', access: true, note: 'Invite crew and managers, give a role, switch a login off.' },
  { id: 'settings', label: 'Settings', group: 'Manage', icon: 'settings', owner: true, note: 'Company details and the way you work.' }
]);
export function allowedRoute(route, role) {
  if (!validRole(role)) return false;
  if (role === 'staff') return route.staff === true;          // the crew login sees only the crew screens
  if (route.staff) return false;                              // and nobody else sees the crew screens
  return (!route.money || canViewMoney(role)) && (!route.owner || canManageSettings(role)) && (!route.access || canManageAccess(role));
}
export function routesFor(role, hide = []) {
  return ROUTES.filter(route => !hide.includes(route.id) && (allowedRoute(route, role) || (validRole(role) && role !== 'staff' && route.visibleToAllSignedIn === true)));
}
export function resolveRoute(id, role) { return routesFor(role).find(route => route.id === id) || routesFor(role)[0] || null; }
