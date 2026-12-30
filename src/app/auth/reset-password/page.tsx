'use client';

import { FormEvent, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, LockKeyhole } from 'lucide-react';
import { createClient } from '@/lib/supabase';
import { MIN_PASSWORD_LENGTH, passwordProblem, readResetCode } from '@/lib/auth/password-reset';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const never = () => () => undefined;

export default function ResetPasswordPage() {
  const router = useRouter();
  const code = useSyncExternalStore(never, () => readResetCode(window.location.hash), () => '');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [saving, setSaving] = useState(false);
  // The code works once. After it is accepted, a refused password can be corrected and saved again.
  const [accepted, setAccepted] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = passwordProblem(password, again);
    setError(problem || '');
    if (problem || !code) return;

    setSaving(true);
    try {
      const supabase = createClient();
      // Used only when the person presses Save: some mail apps open links by themselves,
      // and that would use the code up before they get to it.
      if (!accepted) {
        const { error: codeError } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: code });
        if (codeError) {
          setExpired(true);
          return;
        }
        setAccepted(true);
      }
      const { error: saveError } = await supabase.auth.updateUser({ password });
      if (saveError) {
        setError(saveError.message);
        return;
      }
      // Anyone else still signed in with the old password is signed out.
      await supabase.auth.signOut({ scope: 'others' });
      router.replace('/');
      router.refresh();
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f5f8ff] p-4">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_70px_rgba(15,23,42,0.12)] sm:p-8">
        <img src="/emmytech-logo.png" alt="EmmyTech" className="h-12 w-auto object-contain" />
        {code === null || expired ? (
          <div role="alert" className="mt-6">
            <h1 className="text-3xl font-bold tracking-[-0.04em] text-slate-950">This link no longer works</h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">It has expired, was already used, or was not copied in full. Your password has not changed.</p>
            <Link href="/auth/forgot-password" className="mt-6 inline-flex h-10 w-full items-center justify-center rounded-xl bg-emmy-primary px-5 text-sm font-semibold text-white">Get a new link</Link>
          </div>
        ) : (
          <>
            <h1 className="mt-6 text-3xl font-bold tracking-[-0.04em] text-slate-950">Choose a new password</h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">Use at least {MIN_PASSWORD_LENGTH} characters. Your other devices will be signed out.</p>
            <form onSubmit={handleSubmit} className="mt-7 space-y-4">
              {([['New password', password, setPassword], ['Type it again', again, setAgain]] as const).map(([label, value, change]) => (
                <label key={label} className="block">
                  <span className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</span>
                  <div className="relative"><LockKeyhole className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input type="password" value={value} onChange={(event) => change(event.target.value)} className="pl-10" required autoComplete="new-password" /></div>
                </label>
              ))}
              {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
              <Button type="submit" className="w-full" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save new password</Button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
