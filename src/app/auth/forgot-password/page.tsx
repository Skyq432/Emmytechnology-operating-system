'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Mail, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSending(true);
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      if (response.ok) setSent(true);
      else setError(result?.error || 'The email could not be sent. Try again.');
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f5f8ff] p-4">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_70px_rgba(15,23,42,0.12)] sm:p-8">
        <Link href="/auth/login" className="inline-flex items-center gap-2 text-sm font-semibold text-emmy-primary"><ArrowLeft className="h-4 w-4" /> Back to sign in</Link>
        <img src="/emmytech-logo.png" alt="EmmyTech" className="mt-7 h-12 w-auto object-contain" />

        {sent ? (
          <div role="status" className="mt-6">
            <MailCheck className="h-9 w-9 text-emerald-600" />
            <h1 className="mt-3 text-3xl font-bold tracking-[-0.04em] text-slate-950">Check your email</h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">If <strong className="text-slate-700">{email.trim()}</strong> is a staff account, a link to choose a new password is on its way. Look in Spam too. You can open it on any phone or computer.</p>
            <Button type="button" variant="outline" className="mt-6 w-full" onClick={() => setSent(false)}>Use a different email or send again</Button>
            <p className="mt-3 text-xs text-slate-400">Wait one minute before asking for another email.</p>
          </div>
        ) : (
          <>
            <h1 className="mt-6 text-3xl font-bold tracking-[-0.04em] text-slate-950">Forgot your password?</h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">Type the email you sign in with. We will send you a link to choose a new password.</p>
            <form onSubmit={handleSubmit} className="mt-7 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">Email address</span>
                <div className="relative"><Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="pl-10" required autoComplete="email" /></div>
              </label>
              {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
              <Button type="submit" className="w-full" disabled={sending}>{sending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send the link</Button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
