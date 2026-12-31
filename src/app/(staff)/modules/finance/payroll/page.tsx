// [MERGE] Finance · Payroll. Individual pay: Supreme Administrator only (the database
// returns totals only to everyone else, so nothing private reaches their browser).
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ActionButton, backPath, FormCard, Forms, Input, Note, Notice, PageHead, Section, Select, StatusPill, Two } from '@/components/finance/ui';
import { financeFieldClass, financeLabelClass } from '@/components/finance/styles';
import { StaffPayForm } from '@/components/finance/staff-pay-form';
import { addAdvanceAction, approvePayRunAction, createPayRunAction, markPayRunPaidAction } from '../actions';
import { requireFinancePage } from '@/lib/finance/access';
import { getFinanceReference, getPayroll } from '@/lib/finance/data';
import { formatDay } from '@/lib/finance/dates';
import { first, type SearchParams } from '@/lib/finance/filters';
import { naira } from '@/lib/finance/format';

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Supreme Administrator', admin: 'Administrator', growth_lead: 'Growth Lead', marketing_manager: 'Marketing Manager',
  front_desk: 'Front Desk', operations_lead: 'Operations Lead', technician: 'Technician', sales_analyst: 'Sales Analyst',
};
const monthName = (m: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`));
const mono = 'text-right font-[family-name:var(--font-mono)] tabular-nums whitespace-nowrap';

export default async function FinancePayrollPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireFinancePage('payroll');
  const params = await searchParams;
  const back = backPath('/modules/finance/payroll', params);
  const monthParam = /^\d{4}-\d{2}$/.test(first(params.month) ?? '') ? `${first(params.month)}-01` : null;
  const [ref, data] = await Promise.all([getFinanceReference(), getPayroll(monthParam)]);
  const thisMonth = `${ref.today.slice(0, 7)}-01`;

  const runsTable = (
    <Table>
      <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Staff</TableHead><TableHead className="text-right">Gross pay</TableHead><TableHead className="text-right">Advance repayments</TableHead><TableHead className="text-right">Take-home paid out</TableHead><TableHead>Paid</TableHead></TableRow></TableHeader>
      <TableBody>
        {data.runs.map((r) => (
          <TableRow key={r.id}>
            <TableCell className="whitespace-nowrap font-bold">{data.is_owner ? <a href={`?month=${r.month.slice(0, 7)}`} className="text-emmy-primary no-underline">{monthName(r.month)}</a> : monthName(r.month)}</TableCell>
            <TableCell><StatusPill status={r.status} /></TableCell>
            <TableCell className="text-right">{r.totals.people}</TableCell>
            <TableCell className={mono}>{naira(r.totals.gross)}</TableCell>
            <TableCell className={mono}>{naira(r.totals.deductions)}</TableCell>
            <TableCell className={`${mono} font-bold`}>{naira(r.totals.net)}</TableCell>
            <TableCell className="whitespace-nowrap text-slate-500">{r.paid_date ? `${formatDay(r.paid_date)} · ${r.account_name}` : ''}</TableCell>
          </TableRow>
        ))}
        {data.runs.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-400">No salary runs yet.</TableCell></TableRow> : null}
      </TableBody>
    </Table>
  );

  if (!data.is_owner) {
    return (
      <div className="space-y-6">
        <PageHead title="Payroll" sub="Monthly salary runs" />
        <Notice params={params} />
        <Note>Individual pay is visible to the Supreme Administrator only. You can see the totals.</Note>
        {runsTable}
      </div>
    );
  }

  const run = data.run;
  const staff = ref.staff.filter((s) => s.role !== 'super_admin');
  const active = ref.accounts.filter((a) => a.active);
  const profiles = data.profiles ?? [];
  const editing = profiles.find((p) => p.user_id === first(params.edit));
  const listPath = backPath('/modules/finance/payroll', { ...params, edit: undefined });
  const editHref = (id: string) => `${listPath}${listPath.includes('?') ? '&' : '?'}edit=${id}`;
  const history = (data.history ?? []).filter((h) => h.user_id === editing?.user_id);

  return (
    <div className="space-y-6">
      <PageHead title="Payroll" sub="Staff pay, salary advances and monthly salary runs · Supreme Administrator only" />
      <Notice params={params} />

      {editing ? (
        <div className="space-y-4">
          <StaffPayForm key={editing.user_id} person={editing} history={history} thisMonth={thisMonth} back={listPath} editHref={editHref(editing.user_id)} />
          <Section title={`${editing.name}: pay history`}>
            <Table>
              <TableHeader><TableRow><TableHead>From</TableHead><TableHead>What changed</TableHead><TableHead className="text-right">Salary</TableHead><TableHead className="text-right">Allowance</TableHead><TableHead className="text-right">Commission</TableHead><TableHead>Note</TableHead><TableHead>Saved by</TableHead></TableRow></TableHeader>
              <TableBody>
                {history.map((h, i) => (
                  <TableRow key={`${h.at}-${i}`}>
                    <TableCell className="whitespace-nowrap font-bold">{h.from <= '2000-01-01' ? 'Before records' : monthName(h.from)}</TableCell>
                    <TableCell>{h.kind === 'increment' ? 'Increment' : h.kind === 'start' ? 'First pay' : 'Changed'}</TableCell>
                    <TableCell className={mono}>{naira(h.salary)}</TableCell>
                    <TableCell className={mono}>{naira(h.allowance)}</TableCell>
                    <TableCell className="text-right">{h.commission_percent ? `${h.commission_percent}%` : '—'}</TableCell>
                    <TableCell className="text-slate-500">{h.note}</TableCell>
                    <TableCell className="whitespace-nowrap text-slate-500">{[h.by, formatDay(h.at.slice(0, 10))].filter(Boolean).join(' · ')}</TableCell>
                  </TableRow>
                ))}
                {history.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-400">No pay set yet.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </Section>
        </div>
      ) : null}

      {run ? (
        <Section title={`${monthName(run.month)} salaries`}>
          <div className="flex items-center gap-2"><StatusPill status={run.status} />
            {run.status === 'draft' ? <span className="text-xs text-amber-800">Draft: figures update as sales and advances change. Approving locks them.</span> : null}
          </div>
          <Table>
            <TableHeader><TableRow><TableHead>Staff</TableHead><TableHead className="text-right">Salary</TableHead><TableHead className="text-right">Allowance</TableHead><TableHead className="text-right">Commission</TableHead><TableHead className="text-right">Advance repayment</TableHead><TableHead className="text-right">Take-home</TableHead><TableHead>Pay into</TableHead></TableRow></TableHeader>
            <TableBody>
              {run.lines.map((l) => (
                <TableRow key={l.user_id}>
                  <TableCell>{l.name}<span className="block text-xs text-slate-400">{ROLE_LABELS[l.role] ?? l.role}</span></TableCell>
                  <TableCell className={mono}>{naira(l.salary)}</TableCell>
                  <TableCell className={mono}>{naira(l.allowance)}</TableCell>
                  <TableCell className={mono}>{naira(l.commission)}{l.commission ? <span className="block text-[11px] text-slate-400">on {naira(l.sales)} sales</span> : null}</TableCell>
                  <TableCell className={mono}>{l.deduction ? `−${naira(l.deduction)}` : '—'}</TableCell>
                  <TableCell className={`${mono} font-bold`}>{naira(l.net)}</TableCell>
                  <TableCell className="whitespace-nowrap"><Bank of={l} /></TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-surface-muted font-extrabold">
                <TableCell>Total</TableCell>
                <TableCell className={mono}>{naira(run.lines.reduce((t, l) => t + l.salary, 0))}</TableCell>
                <TableCell className={mono}>{naira(run.lines.reduce((t, l) => t + l.allowance, 0))}</TableCell>
                <TableCell className={mono}>{naira(run.totals.commission)}</TableCell>
                <TableCell className={mono}>{run.totals.deductions ? `−${naira(run.totals.deductions)}` : '—'}</TableCell>
                <TableCell className={mono}>{naira(run.totals.net)}</TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
          {run.status === 'draft' ? (
            <ActionButton action={approvePayRunAction} back={back} fields={{ run: run.id }} label={`Approve ${monthName(run.month)} salaries`} tone="primary" />
          ) : run.status === 'approved' ? (
            <form action={markPayRunPaidAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="_back" value={back} />
              <input type="hidden" name="run" value={run.id} />
              <label className={financeLabelClass}>Paid from<select name="account" required className={financeFieldClass}>{active.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
              <label className={financeLabelClass}>Pay date<input type="date" name="date" defaultValue={ref.today} max={ref.today} required className={financeFieldClass} /></label>
              <button type="submit" className="h-10 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white">Mark as paid</button>
            </form>
          ) : (
            <p className="text-sm text-slate-500">Paid on {formatDay(run.paid_date!)} from {run.account_name}. It shows as money out of that account and as salaries in Reports.</p>
          )}
        </Section>
      ) : null}

      <Section title="All salary runs">{runsTable}</Section>

      <Section title="Staff pay" sub="Press Edit to change a name, account details or salary, or to give an increment.">
        <Table>
          <TableHeader><TableRow><TableHead>Staff</TableHead><TableHead>Pay into</TableHead><TableHead className="text-right">Salary</TableHead><TableHead className="text-right">Allowance</TableHead><TableHead className="text-right">Commission</TableHead><TableHead className="text-right">Advance still owed</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {profiles.map((p) => (
              <TableRow key={p.user_id} className={p.user_id === editing?.user_id ? 'bg-blue-50/60' : undefined}>
                <TableCell>{p.name}<span className="block text-xs text-slate-400">{ROLE_LABELS[p.role] ?? p.role}</span></TableCell>
                <TableCell className="whitespace-nowrap"><Bank of={p} /></TableCell>
                <TableCell className={mono}>{p.has_pay ? naira(p.salary) : <span className="text-slate-400">Not set</span>}
                  {p.next ? <span className="block text-[11px] font-bold text-emerald-700">{naira(p.next.salary)} from {monthName(p.next.from)}</span> : null}
                </TableCell>
                <TableCell className={mono}>{p.allowance ? naira(p.allowance) : '—'}</TableCell>
                <TableCell className="text-right">{p.commission_percent ? `${p.commission_percent}% of their sales` : '—'}</TableCell>
                <TableCell className={mono}>{p.advance_left ? naira(p.advance_left) : '—'}</TableCell>
                <TableCell className="text-right"><a href={editHref(p.user_id)} aria-label={`Edit ${p.name}`} className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 no-underline hover:text-emmy-primary">Edit</a></TableCell>
              </TableRow>
            ))}
            {profiles.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-400">No staff yet.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </Section>

      <Forms>
        <FormCard title="Give a salary advance" hint="Paid out now, taken back from salary each month until cleared." action={addAdvanceAction} back={back} submit="Save advance">
          <Select name="user" required>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
          <Two>
            <Input name="amount" type="number" min="1" step="0.01" placeholder="Amount ₦" required />
            <Input name="per_month" type="number" min="1" step="0.01" placeholder="Take back per month ₦" required />
          </Two>
          <Two>
            <Select name="account" required>{active.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
            <Input name="date" type="date" defaultValue={ref.today} max={ref.today} required />
          </Two>
        </FormCard>
        {data.runs.some((r) => r.month.slice(0, 7) === thisMonth.slice(0, 7)) ? null : (
          <FormCard title={`Start ${monthName(thisMonth)} salaries`} hint="Creates a draft from everyone's pay, commission and advances." action={createPayRunAction} back={back} submit="Create salary run">
            <input type="hidden" name="month" value={thisMonth} />
          </FormCard>
        )}
      </Forms>

      {(data.advances ?? []).length > 0 ? (
        <Section title="Salary advances given">
          <Table>
            <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Staff</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Per month</TableHead><TableHead>Paid from</TableHead></TableRow></TableHeader>
            <TableBody>
              {(data.advances ?? []).map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="whitespace-nowrap text-slate-500">{formatDay(a.date)}</TableCell>
                  <TableCell>{a.name}</TableCell>
                  <TableCell className={mono}>{naira(a.amount)}</TableCell>
                  <TableCell className={mono}>{naira(a.per_month)}</TableCell>
                  <TableCell>{a.account_name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      ) : null}
    </div>
  );
}

function Bank({ of }: { of: { bank_name: string | null; account_number: string | null; account_name: string | null } }) {
  if (!of.account_number && !of.bank_name) return <span className="text-xs text-slate-400">No account saved</span>;
  return (
    <span className="text-sm">
      <span className="font-[family-name:var(--font-mono)] font-bold">{of.account_number ?? '—'}</span>
      <span className="block text-xs text-slate-500">{[of.bank_name, of.account_name].filter(Boolean).join(' · ')}</span>
    </span>
  );
}
