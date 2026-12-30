'use client';
// Edit one staff member's name, account details and pay. Client side so the new salary
// shows while typing and nothing typed is lost if the database refuses the change.
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Card } from '@/components/ui/card';
import { saveStaffPayAction } from '@/app/(staff)/modules/finance/actions';
import { naira } from '@/lib/finance/format';
import { newSalary, payIn } from '@/lib/finance/pay';
import type { PayChange, Payroll } from '@/lib/finance/types';
import { Field, Input, Select } from './ui';

type Person = NonNullable<Payroll['profiles']>[number];

export function StaffPayForm({ person, history, thisMonth, back, editHref }: {
  person: Person; history: PayChange[]; thisMonth: string;
  /** The list, for Close and after a good save. */
  back: string;
  /** This form, for when the save is refused. */
  editHref: string;
}) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const month = typed.from_month || thisMonth.slice(0, 7);
  const base = payIn(history, month);
  const start: Record<string, string> = {
    name: person.name, bank_name: person.bank_name ?? '', account_number: person.account_number ?? '', account_name: person.account_name ?? '',
    salary: base ? String(base.salary) : '', allowance: base?.allowance ? String(base.allowance) : '',
    commission: base?.commission_percent ? String(base.commission_percent) : '', from_month: thisMonth.slice(0, 7), increment_type: 'naira',
  };
  const field = (name: string) => ({
    name, value: typed[name] ?? start[name] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setTyped((old) => ({ ...old, [name]: e.target.value })),
  });
  const raise = base ? newSalary(base.salary, typed.increment ?? '', typed.increment_type === 'percent') : null;

  return (
    <Card className="p-5">
      <form action={saveStaffPayAction} className="grid gap-5">
        <input type="hidden" name="_back" value={back} />
        <input type="hidden" name="_back_error" value={editHref} />
        <input type="hidden" name="user" value={person.user_id} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-950">Edit {person.name}</h2>
            <p className="mt-1 text-xs text-slate-500">{person.has_pay ? `Now on ${naira(person.salary)} a month${person.allowance ? ` plus ${naira(person.allowance)} allowance` : ''}.` : 'No pay set yet.'}</p>
          </div>
          <a href={back} className="text-sm font-bold text-slate-500 no-underline hover:text-emmy-primary">Close</a>
        </div>

        <fieldset className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <legend className="mb-2 text-sm font-extrabold text-slate-950">Name and account details</legend>
          <Field label="Full name"><Input {...field('name')} required maxLength={120} /></Field>
          <Field label="Bank"><Input {...field('bank_name')} maxLength={80} placeholder="e.g. Access Bank" /></Field>
          <Field label="Account number"><Input {...field('account_number')} inputMode="numeric" maxLength={14} placeholder="10 digits" /></Field>
          <Field label="Name on the account"><Input {...field('account_name')} maxLength={120} /></Field>
        </fieldset>

        <fieldset className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <legend className="mb-2 text-sm font-extrabold text-slate-950">Monthly pay</legend>
          <Field label="Salary ₦"><Input {...field('salary')} {...(raise !== null ? { value: String(base?.salary ?? '') } : {})} type="number" min="0" step="0.01" required disabled={raise !== null} /></Field>
          <Field label="Allowance ₦"><Input {...field('allowance')} type="number" min="0" step="0.01" placeholder="0" /></Field>
          <Field label="Commission % of their sales"><Input {...field('commission')} type="number" min="0" max="20" step="0.5" placeholder="0" /></Field>
          <Field label="Start from"><Input {...field('from_month')} type="month" required /></Field>
        </fieldset>

        {base ? (
          <fieldset className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 sm:grid-cols-[1fr_9rem_1.4fr] sm:items-end">
            <legend className="px-1 text-sm font-extrabold text-emerald-900">Give an increment</legend>
            <Field label="Add"><Input {...field('increment')} type="number" min="0" step="0.01" placeholder="Leave empty for no increment" /></Field>
            <Field label="In"><Select {...field('increment_type')}><option value="naira">₦</option><option value="percent">%</option></Select></Field>
            <p className="pb-2 text-sm text-emerald-900" aria-live="polite">{raise !== null ? <>New salary: <strong>{naira(raise)}</strong> (from {naira(base.salary)})</> : 'Type an amount to see the new salary.'}</p>
          </fieldset>
        ) : null}

        <Field label="Note (optional)"><Input {...field('note')} maxLength={200} placeholder="e.g. Yearly review" /></Field>
        <div className="flex flex-wrap items-center gap-3">
          <SaveButton />
          <p className="text-xs text-slate-500">Months already approved keep the pay they were approved with. Old pay stays in the history.</p>
        </div>
      </form>
    </Card>
  );
}

function SaveButton() {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className="h-10 rounded-xl bg-emmy-primary px-5 text-sm font-semibold text-white shadow-sm hover:bg-emmy-primary-light disabled:opacity-60">{pending ? 'Saving…' : 'Save'}</button>;
}
