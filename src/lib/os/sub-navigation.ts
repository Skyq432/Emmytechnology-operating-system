import {
  Activity,
  Banknote,
  BarChart3,
  Boxes,
  CircleGauge,
  ClipboardList,
  ContactRound,
  FileText,
  Gamepad2,
  ScanEye,
  Gauge,
  HandCoins,
  Link2,
  ListTodo,
  MessageCircle,
  MessageSquareText,
  NotebookPen,
  Package,
  ReceiptText,
  Repeat2,
  RotateCcw,
  Settings,
  Share2,
  ShoppingBag,
  Stethoscope,
  Store,
  Tags,
  Target,
  Terminal,
  Users,
  UsersRound,
  Wallet,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { operationsNavKeys, salesNavKeys, type ModuleSlug } from '@/lib/auth/roles';
import { OPERATIONS_NAV } from '@/lib/operations/help';
import { canLogPettyCash, canViewFinance, FINANCE_NAV, financeNavKeys, type FinanceNavKey } from '@/lib/finance/permissions';
import { SALES_NAV } from '@/lib/sales/navigation';

export interface ModuleSubNavItem {
  key: string;
  href: string;
  label: string;
  icon: LucideIcon;
  help?: string;
  /** Exact-match this href instead of prefix-matching (use for the module's own root/overview link). */
  exact?: boolean;
}

const SALES_ICONS: Record<(typeof SALES_NAV)[number]['key'], LucideIcon> = {
  overview: Gauge,
  direct: ShoppingBag,
  quotations: FileText,
  orders: ClipboardList,
  payments: Banknote,
  receipts: ReceiptText,
  customers: UsersRound,
  credit: WalletCards,
  returns: RotateCcw,
  team: HandCoins,
  reports: BarChart3,
  settings: Settings,
  referralTracker: Share2,
  pos: Wallet,
  sqlConsole: Terminal,
};

const OPERATIONS_ICONS: Record<(typeof OPERATIONS_NAV)[number]['key'], LucideIcon> = {
  overview: Gauge,
  orders: ClipboardList,
  products: Package,
  inventory: Boxes,
  stores: Store,
  transfers: Repeat2,
  suppliers: UsersRound,
  repairs: Stethoscope,
  websiteLinks: Link2,
};

const FINANCE_ICONS: Record<FinanceNavKey, LucideIcon> = {
  overview: Gauge,
  moneyIn: Banknote,
  accounts: Wallet,
  expenses: ReceiptText,
  receivables: HandCoins,
  payables: WalletCards,
  payroll: Users,
  ambassadors: Share2,
  budgets: Target,
  reports: BarChart3,
  costs: Tags,
  pettyCash: Wallet,
};

function buildFinanceNav(role: string | null | undefined): ModuleSubNavItem[] {
  return financeNavKeys(role).map((key) => ({
    key,
    href: FINANCE_NAV[key].href,
    label: FINANCE_NAV[key].label,
    icon: FINANCE_ICONS[key],
    help: FINANCE_NAV[key].description,
    exact: FINANCE_NAV[key].href === '/modules/finance',
  }));
}

function buildSalesNav(role: string | null | undefined): ModuleSubNavItem[] {
  const allowed = salesNavKeys(role);
  return SALES_NAV.filter((item) => allowed.includes(item.key)).map((item) => ({
    key: item.key,
    href: item.href,
    label: item.label,
    icon: SALES_ICONS[item.key],
    exact: item.href === '/modules/sales',
  }));
}

function buildOperationsNav(role: string | null | undefined): ModuleSubNavItem[] {
  const allowed = operationsNavKeys(role);
  const items: ModuleSubNavItem[] = OPERATIONS_NAV.filter((item) => allowed.includes(item.key)).map((item) => ({
    key: item.key,
    href: item.href,
    label: item.label,
    icon: OPERATIONS_ICONS[item.key],
    help: item.help,
    exact: item.href === '/modules/operations',
  }));
  // Branch staff (Front Desk, Technician, Operations Lead) have no Finance module,
  // so their one Finance page, Petty cash, is reached from here.
  if (canLogPettyCash(role) && !canViewFinance(role)) {
    items.push({ key: 'pettyCash', href: FINANCE_NAV.pettyCash.href, label: FINANCE_NAV.pettyCash.label, icon: FINANCE_ICONS.pettyCash, help: FINANCE_NAV.pettyCash.description });
  }
  return items;
}

// Marketing has no single flat section list — which sections apply depends on which
// "solution" (Ambassador vs Spin Wheel) the current page belongs to. Mirrors the logic
// that used to live in MarketingContextBar; that component now only renders the page
// title, since the sidebar owns section navigation.
const AMBASSADOR_MARKETING_NAV: ModuleSubNavItem[] = [
  { key: 'ambassador', href: '/modules/marketing/ambassador', label: 'Overview', icon: Activity, exact: true },
  { key: 'ambassadors', href: '/modules/marketing/ambassadors', label: 'Ambassadors', icon: Users },
  { key: 'leads', href: '/modules/marketing/leads', label: 'Leads', icon: MessageCircle },
  { key: 'conversions', href: '/modules/marketing/conversions', label: 'Conversions', icon: BarChart3 },
  { key: 'activities', href: '/modules/marketing/activities', label: 'Activity Reviews', icon: Activity },
  { key: 'whatsapp-intake', href: '/modules/marketing/whatsapp-intake', label: 'WhatsApp Intake', icon: MessageSquareText },
  { key: 'products', href: '/modules/marketing/products', label: 'Products', icon: Package },
  { key: 'invite', href: '/modules/marketing/invite', label: 'Invitations', icon: Link2 },
  // Same standalone page linked from the Sales sub-nav (see sales/navigation.ts) —
  // marketing_manager reaches it here since they have no 'sales' module access.
  { key: 'referral-tracker', href: '/modules/referral-tracker', label: 'Referral Tracker', icon: Share2 },
  { key: 'settings', href: '/modules/marketing/settings', label: 'Settings', icon: Settings },
];

const GAME_MARKETING_NAV: ModuleSubNavItem[] = [
  { key: 'game', href: '/modules/marketing/game', label: 'EmmyTechooooo! Game', icon: Gamepad2, exact: true },
  { key: 'read-the-room', href: '/modules/marketing/read-the-room', label: 'Read the Room', icon: ScanEye },
  { key: 'leads', href: '/modules/marketing/leads', label: 'Leads', icon: MessageCircle },
];

const READ_THE_ROOM_MARKETING_NAV: ModuleSubNavItem[] = [
  { key: 'read-the-room', href: '/modules/marketing/read-the-room', label: 'Read the Room', icon: ScanEye, exact: true },
  { key: 'game', href: '/modules/marketing/game', label: 'EmmyTechooooo! Game', icon: Gamepad2 },
];

const SPIN_WHEEL_MARKETING_NAV: ModuleSubNavItem[] = [
  { key: 'spin-wheel', href: '/modules/marketing/spin-wheel', label: 'Spin Wheel Console', icon: CircleGauge, exact: true },
];

const DEFAULT_MARKETING_NAV: ModuleSubNavItem[] = [
  { key: 'ambassador', href: '/modules/marketing/ambassador', label: 'Ambassador', icon: Users },
  { key: 'spin-wheel', href: '/modules/marketing/spin-wheel', label: 'Spin Wheel', icon: CircleGauge },
  { key: 'game', href: '/modules/marketing/game', label: 'EmmyTechooooo! Game', icon: Gamepad2 },
  { key: 'read-the-room', href: '/modules/marketing/read-the-room', label: 'Read the Room', icon: ScanEye },
];

function buildMarketingNav(pathname: string): ModuleSubNavItem[] {
  if (pathname.startsWith('/modules/marketing/spin-wheel')) return SPIN_WHEEL_MARKETING_NAV;
  if (pathname.startsWith('/modules/marketing/read-the-room')) return READ_THE_ROOM_MARKETING_NAV;
  if (pathname.startsWith('/modules/marketing/game')) return GAME_MARKETING_NAV;
  if (AMBASSADOR_MARKETING_NAV.some((item) => pathname.startsWith(item.href))) return AMBASSADOR_MARKETING_NAV;
  return DEFAULT_MARKETING_NAV;
}

// CRM has no role-based item filtering today — module access is all-or-nothing
// (see MODULE_ACCESS in roles.ts), so every role that can reach CRM sees all 7 views.
const CRM_NAV: ModuleSubNavItem[] = [
  { key: 'dashboard', href: '/modules/crm', label: 'Dashboard', icon: Gauge, exact: true },
  { key: 'leads', href: '/modules/crm/leads', label: 'Leads', icon: Users },
  { key: 'funnel', href: '/modules/crm/funnel', label: 'Funnel', icon: Target },
  { key: 'contacts', href: '/modules/crm/contacts', label: 'Contacts', icon: ContactRound },
  { key: 'tasks', href: '/modules/crm/tasks', label: 'Tasks', icon: ListTodo },
  { key: 'notes', href: '/modules/crm/notes', label: 'Notes', icon: NotebookPen },
  { key: 'handoff', href: '/modules/crm/handoff', label: 'WhatsApp Handoff', icon: MessageCircle },
];

/**
 * The AppShell sidebar's second segment: whichever module is active gets its section
 * list rendered here, filtered to what the role can see. Empty array means the module
 * has no sections of its own (Reports, Administration today) — the sidebar
 * simply renders nothing for that segment rather than an empty card.
 */
export function getModuleSubNav(slug: ModuleSlug, role: string | null | undefined, pathname: string): ModuleSubNavItem[] {
  if (slug === 'sales') return buildSalesNav(role);
  if (slug === 'operations') return buildOperationsNav(role);
  if (slug === 'marketing') return buildMarketingNav(pathname);
  if (slug === 'crm') return CRM_NAV;
  if (slug === 'finance') return buildFinanceNav(role);
  return [];
}
