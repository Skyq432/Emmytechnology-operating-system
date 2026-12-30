// Finance · Ambassadors: everything they earned, what EmmyTech owes them, and paying them.
// Payments happen here only; Marketing shows the history.
import { Badge } from '@/components/ui/badge';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { backPath, Field, FormCard, Forms, Input, Note, Notice, PageHead, Section, Select, Two } from '@/components/finance/ui';
import { assignPaymentAccountAction, payAmbassadorAction } from '../actions';
import { requireFinancePage } from '@/lib/finance/access';
import { getFinanceAmbassadors, getFinanceReference } from '@/lib/finance/data';
import { first, type SearchParams } from '@/lib/finance/filters';
import { lagosDateTimeLabel, naira } from '@/lib/finance/format';
import { getFinancePeriod } from '@/lib/finance/period-source';

const mono = 'text-right font-[family-name:var(--font-mono)] tabular-nums whitespace-nowrap';
const KIND = { commission: ['Commission', 'default'], bonus: ['Bonus', 'warning'], payment: ['Payment', 'success'] } as const;

export default async function FinanceAmbassadorsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireFinancePage('ambassadors');
  const params = await searchParams;
  const back = backPath('/modules/finance/ambassadors', { ...params, pay: undefined });
  const period = await getFinancePeriod(params);
  const [ref, data] = await Promise.all([getFinanceReference(), getFinanceAmbassadors(period)]);
  const active = ref.accounts.filter((a) => a.active);
  const owed = data.people.filter((p) => p.balance > 0);
  const chosen = owed.find((p) => p.id === first(params.pay)) ?? null;
  const wrong = data.people.filter((p) => Math.abs(p.balance - p.worked_out) >= 1);

  return (
    <div className="space-y-6">
      <PageHead title="Ambassadors" sub={period.label} />
      <Notice params={params} />
      {!data.can_manage ? <Note>View only. Administrators pay ambassadors.</Note> : null}

      <StatGrid>
        <StatTile label="We owe ambassadors now" value={naira(data.owed)} tone="secondary" description={`${data.owed_count} ${data.owed_count === 1 ? 'person' : 'people'} waiting (all dates).`} />
        <StatTile label="Commissions earned" value={naira(data.earned_in_period)} tone="primary" description="In this period." />
        <StatTile label="Bonuses given" value={naira(data.bonuses_in_period)} tone="purple" description="In this period." />
        <StatTile label="Paid out" value={naira(data.paid_in_period)} tone="danger" description={`In this period. ${naira(data.paid_all_time)} since the beginning.`} />
      </StatGrid>

      {data.unplaced.count > 0 ? <Note tone="amber">{data.unplaced.count} {data.unplaced.count === 1 ? 'payment' : 'payments'} ({naira(data.unplaced.amount)}) made before this page existed {data.unplaced.count === 1 ? 'has' : 'have'} no account yet. Choose the account in the list below so your balances are right.</Note> : null}
      {wrong.length > 0 ? <Note tone="amber">{wrong.length} {wrong.length === 1 ? 'balance does' : 'balances do'} not match what was earned minus what was paid. {wrong.length === 1 ? 'It is' : 'They are'} marked <strong>Check</strong> below. Look at {wrong.length === 1 ? 'it' : 'those'} before paying.</Note> : null}

      {data.can_manage && owed.length > 0 ? (
        <Forms>
          <div className="md:col-span-2">
            <FormCard key={chosen?.id ?? 'any'} title={chosen ? `Pay ${chosen.name}` : 'Pay an ambassador'} hint="Send the money first, then save it here. It leaves the account you choose and comes off what we owe them." action={payAmbassadorAction} back={back} submit="Save payment">
              <Two>
                <Field label="Ambassador"><Select name="ambassador" required defaultValue={chosen?.id ?? ''}><option value="" disabled>Choose…</option>{owed.map((p) => <option key={p.id} value={p.id}>{p.name} · owed {naira(p.balance)}</option>)}</Select></Field>
                <Field label="Amount ₦"><Input name="amount" type="number" min="1" step="0.01" max={chosen?.balance} defaultValue={chosen?.balance} required /></Field>
                <Field label="Paid from"><Select name="account" required defaultValue=""><option value="" disabled>Choose account…</option>{active.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
                <Field label="Date paid"><Input name="date" type="date" defaultValue={ref.today} max={ref.today} required /></Field>
              </Two>
              {chosen ? <Note>Pay into: {chosen.account_number ? <strong>{[chosen.account_number, chosen.bank_name, chosen.account_name].filter(Boolean).join(' · ')}</strong> : 'no account details saved for this ambassador.'}</Note> : null}
              <Input name="note" placeholder="Note (optional)" maxLength={200} />
            </FormCard>
          </div>
        </Forms>
      ) : null}

      <Section title="Every ambassador" sub="All dates.">
        <Table>
          <TableHeader><TableRow><TableHead>Ambassador</TableHead>{data.can_manage ? <TableHead>Pay into</TableHead> : null}<TableHead className="text-right">Commissions</TableHead><TableHead className="text-right">Bonuses</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">We owe</TableHead>{data.can_manage ? <TableHead /> : null}</TableRow></TableHeader>
          <TableBody>
            {data.people.map((p) => (
              <TableRow key={p.id}>
                <TableCell><span className="font-bold">{p.name}</span><span className="block text-xs text-slate-400">{p.tag}{p.status !== 'active' ? ` · ${p.status}` : ''}</span></TableCell>
                {data.can_manage ? <TableCell className="whitespace-nowrap text-xs text-slate-500">{p.account_number ? <><span className="font-[family-name:var(--font-mono)] text-sm font-bold text-slate-800">{p.account_number}</span><span className="block">{[p.bank_name, p.account_name].filter(Boolean).join(' · ')}</span></> : 'No account saved'}</TableCell> : null}
                <TableCell className={mono}>{naira(p.commissions)}</TableCell>
                <TableCell className={mono}>{naira(p.bonuses)}</TableCell>
                <TableCell className={mono}>{naira(p.paid)}</TableCell>
                <TableCell className={`${mono} font-bold`}>{naira(p.balance)}
                  {Math.abs(p.balance - p.worked_out) >= 1 ? <span className="ml-auto mt-1 block max-w-40 whitespace-normal font-sans text-[11px] font-bold text-amber-700">Check: earned minus paid is {naira(p.worked_out)}</span> : null}
                </TableCell>
                {data.can_manage ? <TableCell className="text-right">{p.balance > 0 ? <a href={`${back}${back.includes('?') ? '&' : '?'}pay=${p.id}`} aria-label={`Pay ${p.name}`} className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 no-underline hover:text-emmy-primary">Pay</a> : null}</TableCell> : null}
              </TableRow>
            ))}
            {data.people.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-400">No ambassadors yet.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </Section>

      <Section title="What happened in this period" sub={data.activity_count > data.activity.length ? `Showing the latest ${data.activity.length} of ${data.activity_count}. Choose shorter dates to see the rest.` : undefined}>
        <Table>
          <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Ambassador</TableHead><TableHead>What</TableHead><TableHead>Details</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.activity.map((a) => (
              <TableRow key={`${a.kind}-${a.id}`}>
                <TableCell className="whitespace-nowrap text-slate-500">{lagosDateTimeLabel(a.at)}</TableCell>
                <TableCell className="font-bold">{a.name}</TableCell>
                <TableCell><Badge variant={KIND[a.kind][1]}>{KIND[a.kind][0]}</Badge></TableCell>
                <TableCell className="text-slate-500">{a.note}</TableCell>
                <TableCell>
                  {a.account_name ?? (a.unplaced && data.can_manage ? (
                    <form action={assignPaymentAccountAction} className="flex items-center gap-2">
                      <input type="hidden" name="_back" value={back} />
                      <input type="hidden" name="source_type" value="ambassador_payout" />
                      <input type="hidden" name="source_id" value={a.id} />
                      <Select name="account" required defaultValue="" aria-label={`Account the payment to ${a.name} came from`}><option value="" disabled>Choose account…</option>{active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
                      <button type="submit" className="h-8 rounded-lg bg-emmy-primary px-3 text-xs font-bold text-white">Save</button>
                    </form>
                  ) : a.kind === 'payment' ? <span className="text-xs text-slate-400">{a.unplaced ? 'Not chosen yet' : 'Before Finance started'}</span> : null)}
                </TableCell>
                <TableCell className={`${mono} font-bold`}>{a.kind === 'payment' ? `−${naira(a.amount)}` : naira(a.amount)}</TableCell>
              </TableRow>
            ))}
            {data.activity.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center text-slate-400">Nothing in this period. Change the dates at the top to see more.</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </Section>
    </div>
  );
}
