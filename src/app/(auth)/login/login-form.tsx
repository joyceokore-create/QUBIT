"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { z } from "zod";
import { useFieldErrors, type FieldBinding } from "@/components/forms/use-field-errors";
import { SSO_PROVIDER_ID } from "@/lib/sso";
import {
  AUTH_INPUT_CLASS,
  AUTH_LINK_CLASS,
  AUTH_PRIMARY_CLASS,
  AUTH_SECONDARY_CLASS,
  AuthField,
  AuthHeading,
  AuthShell,
  OrgChip,
} from "@/components/auth/auth-shell";

/** A synthetic demo identity for the quick sign-in (built server-side, non-production). */
export interface DemoAccount {
  name: string;
  email: string;
  password: string;
  initial: string;
  brand: string;
}

interface LoginFormProps {
  callbackUrl: string;
  /** All AZURE_AD_* env vars configured — resolved server-side, arrives as a plain boolean. */
  ssoEnabled?: boolean;
  /** Pre-mapped message for an ?error= carried back from the OAuth callback. */
  ssoError?: string | null;
  /** Empty in production. */
  demoAccounts?: DemoAccount[];
}

type OrgLookup =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "found"; tenantName: string; tenantSlug: string }
  | { status: "not-found" };

/** UX plan D8c: one screen per step, each with its own illustration and line. */
type Step = "email" | "password" | "code";

// A domain needs at least one dot to be worth looking up — skips a request per keystroke.
function looksLikeCompleteDomain(email: string): boolean {
  const domain = email.split("@")[1];
  return Boolean(domain && domain.includes(".") && !domain.endsWith("."));
}

const SignInEmailSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter your work email.")
    .refine(looksLikeCompleteDomain, "Enter your full work email, for example name@company.com."),
});
const SignInCodeSchema = z.object({
  totpCode: z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."),
});

function MicrosoftMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

function Spinner() {
  return <span aria-hidden="true" className="size-[15px] animate-spin rounded-full border-2 border-current/30 border-t-current" />;
}

export function LoginForm({ callbackUrl, ssoEnabled = false, ssoError = null, demoAccounts = [] }: LoginFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(ssoError);
  const [loading, setLoading] = useState(false);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [org, setOrg] = useState<OrgLookup>({ status: "idle" });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusRef = useRef<HTMLInputElement | null>(null);
  // docs/08 § Errors: format problems show on the field. Wrong email/password/code stays ONE
  // generic form-level message (never which part was wrong).
  const emailErrors = useFieldErrors({ schema: SignInEmailSchema, values: { email }, idPrefix: "" });
  const codeErrors = useFieldErrors({ schema: SignInCodeSchema, values: { totpCode }, idPrefix: "" });

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!looksLikeCompleteDomain(email)) {
      setOrg({ status: "idle" });
      return;
    }
    setOrg({ status: "checking" });
    const controller = new AbortController();
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/auth/resolve-org?email=${encodeURIComponent(email)}`, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          setOrg({ status: "found", tenantName: data.tenantName, tenantSlug: data.tenantSlug });
        } else {
          setOrg({ status: "not-found" });
        }
      } catch {
        // Aborted or a network hiccup — this is a UX nicety, not the source of truth.
      }
    }, 400);
    return () => {
      controller.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [email]);

  // Move focus to the step's field so keyboard users land where they type next.
  useEffect(() => {
    focusRef.current?.focus();
  }, [step]);

  function goToPassword(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!emailErrors.validate()) return;
    if (org.status === "not-found") {
      emailErrors.setServerErrors({ email: "No organisation uses that email domain. Check it, or request access." });
      return;
    }
    setStep("password");
  }

  async function submitCredentials(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (step === "code" && !codeErrors.validate()) return;
    setLoading(true);
    const result = await signIn("credentials", { email, password, totpCode: totpCode || undefined, redirect: false });
    setLoading(false);
    if (!result || result.error) {
      // One generic message on purpose: never reveal whether the email, password or code
      // was the wrong part.
      setError(
        step === "code"
          ? "That didn't work. Check the code, or go back and check your password."
          : "Invalid email or password. If your account uses an authenticator app, enter its code.",
      );
      return;
    }
    router.push(callbackUrl);
    router.refresh();
  }

  function handleMicrosoftSignIn() {
    setError(null);
    // The spinner stays on until the full-page redirect to Entra actually navigates away;
    // MFA (if the org requires it) happens there, and a completed Microsoft authentication
    // comes back as an active session.
    setSsoLoading(true);
    void signIn(SSO_PROVIDER_ID, { redirectTo: callbackUrl }).catch(() => setSsoLoading(false));
  }

  function applyDemo(d: DemoAccount) {
    setEmail(d.email);
    setPassword(d.password);
    setTotpCode("");
    setError(null);
    setStep("password");
  }

  const resolved = org.status === "found";
  const loginBrand = resolved && org.tenantSlug === "riverbank" ? "var(--rbrand)" : "var(--pbrand)";
  const orgName = resolved ? org.tenantName : null;

  const art =
    step === "code"
      ? { art: "mfa" as const, heading: orgName ? `Keep ${orgName}’s data safe` : "Keep your data safe", sentence: "A code from your authenticator app confirms it’s really you." }
      : step === "password"
        ? { art: "hero" as const, heading: "Know what needs you today", sentence: "Your home page opens on what needs your attention first, for your role." }
        : { art: "hero" as const, heading: "Run every project in one place", sentence: orgName ? `Portfolios, projects, risks and weekly reporting for ${orgName}, in one place.` : "Portfolios, projects, risks and weekly reporting, in one place." };

  const errorLine = error && (
    <p role="alert" className="text-[12.5px] text-[var(--l-err)]">
      {error}
    </p>
  );

  return (
    <AuthShell brand={loginBrand} footer={orgName ?? undefined} {...art}>
      {/* SSO configured → Microsoft is the ONLY sign-in method (unchanged behaviour). */}
      {ssoEnabled && (
        <>
          <AuthHeading title="Sign In to QUBIT" lead="Use your work Microsoft account to continue." />
          <button type="button" onClick={handleMicrosoftSignIn} disabled={ssoLoading} aria-busy={ssoLoading} className={AUTH_SECONDARY_CLASS}>
            {ssoLoading ? (
              <>
                <Spinner />
                Connecting to Microsoft…
              </>
            ) : (
              <>
                <MicrosoftMark />
                Sign In with Microsoft
              </>
            )}
          </button>
          {errorLine}
        </>
      )}

      {!ssoEnabled && step === "email" && (
        <form onSubmit={goToPassword} className="flex flex-col gap-4" noValidate>
          <AuthHeading title="Sign In to QUBIT" lead="Use your work email to continue." />
          <AuthField id="email" label="Work email" hint="Your email domain identifies your organisation." error={emailErrors.errors.email}>
            <input
              ref={focusRef}
              {...emailErrors.bind("email")}
              type="email"
              autoComplete="email"
              required
              placeholder="name@company.com"
              className={AUTH_INPUT_CLASS}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </AuthField>
          {errorLine}
          <button type="submit" className={AUTH_PRIMARY_CLASS}>
            Continue
          </button>
          <div className="flex items-center justify-between text-[12.5px] text-[var(--l-ink-3)]">
            <span>New to QUBIT?</span>
            <Link href="/request-access" className={AUTH_LINK_CLASS}>
              Request Access
            </Link>
          </div>
        </form>
      )}

      {!ssoEnabled && step === "password" && (
        <form onSubmit={submitCredentials} className="flex flex-col gap-4" noValidate>
          {orgName && <OrgChip name={orgName} />}
          <AuthHeading title="Welcome Back" />
          <div className="flex items-center justify-between gap-3 text-[12.5px] text-[var(--l-ink-3)]">
            <span className="truncate">{email}</span>
            <button type="button" className={AUTH_LINK_CLASS} onClick={() => { setStep("email"); setError(null); }}>
              Change
            </button>
          </div>
          <AuthField id="password" label="Password">
            <input
              ref={focusRef}
              id="password"
              type="password"
              autoComplete="current-password"
              required
              placeholder="Enter your password"
              className={AUTH_INPUT_CLASS}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </AuthField>
          <ForgotPassword />
          {errorLine}
          <button type="submit" disabled={loading} aria-busy={loading} className={AUTH_PRIMARY_CLASS}>
            {loading ? <><Spinner />Signing in…</> : "Sign In"}
          </button>
          <div className="flex items-center justify-between text-[12.5px] text-[var(--l-ink-3)]">
            <span>Use an authenticator app?</span>
            <button type="button" className={AUTH_LINK_CLASS} onClick={() => { setStep("code"); setError(null); }}>
              Enter Your Code
            </button>
          </div>
        </form>
      )}

      {!ssoEnabled && step === "code" && (
        <form onSubmit={submitCredentials} className="flex flex-col gap-4" noValidate>
          <AuthHeading title="Enter Your Code" lead="Open your authenticator app and enter the 6-digit code for QUBIT." />
          <AuthField id="totpCode" label="Authenticator code" error={codeErrors.errors.totpCode}>
            <OtpBoxes inputRef={focusRef} value={totpCode} onChange={setTotpCode} binding={codeErrors.bind("totpCode")} />
          </AuthField>
          {errorLine}
          <button type="submit" disabled={loading} aria-busy={loading} className={AUTH_PRIMARY_CLASS}>
            {loading ? <><Spinner />Verifying…</> : "Verify"}
          </button>
          <div className="flex items-center justify-between text-[12.5px] text-[var(--l-ink-3)]">
            <button type="button" className={AUTH_LINK_CLASS} onClick={() => { setStep("password"); setError(null); }}>
              Back
            </button>
            <span>Lost your device? Contact your administrator.</span>
          </div>
        </form>
      )}

      {!ssoEnabled && step === "email" && demoAccounts.length > 0 && (
        <div className="flex flex-col gap-2.5 border-t border-[var(--l-hair)] pt-4">
          <span className="text-[11px] font-semibold uppercase tracking-[.12em] text-[var(--l-ink-3)]">Demo quick sign-in</span>
          <div className="flex flex-col gap-2 sm:flex-row">
            {demoAccounts.map((d) => (
              <button
                key={d.email}
                type="button"
                onClick={() => applyDemo(d)}
                className="flex h-10 items-center gap-2.5 rounded-[10px] sm:flex-1 border border-[var(--l-field-bd)] px-3 text-left outline-none transition-colors hover:border-[var(--login-brand)] focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_oklab,var(--login-brand)_35%,transparent)]"
              >
                <span className="flex size-6 flex-none items-center justify-center rounded-full text-[11px] font-extrabold text-white" style={{ background: d.brand }}>
                  {d.initial}
                </span>
                <span className="truncate text-[13px] font-semibold text-[var(--l-ink)]">{d.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}

/** "Forgot password?" — QUBIT has no self-service reset: an administrator sends a one-time
 * reset link (Users › Edit). Says so instead of linking to a page that doesn't exist. */
function ForgotPassword() {
  const [open, setOpen] = useState(false);
  return (
    <div className="-mt-2 flex flex-col items-end gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={AUTH_LINK_CLASS}>
        Forgot password?
      </button>
      {open && (
        <p className="self-stretch rounded-[10px] bg-[var(--l-chip-bg)] px-3 py-2 text-[12.5px] text-[var(--l-ink-2)]" aria-live="polite">
          Ask your administrator to send you a reset link. It arrives by email, works once and expires in 72 hours.
        </p>
      )}
    </div>
  );
}

/** Design spec v2 code entry: six boxes, the current one ringed in brand. One real input sits
 * over the boxes (transparent text), so paste, autofill and screen readers work as normal. */
function OtpBoxes({ value, onChange, inputRef, binding }: { value: string; onChange: (v: string) => void; inputRef?: React.Ref<HTMLInputElement>; binding?: FieldBinding }) {
  const [focused, setFocused] = useState(false);
  // docs/08 § Errors: the whole group turns red when the code is invalid (one message under it).
  const invalid = Boolean(binding?.["aria-invalid"]);
  return (
    <div className="relative">
      <div aria-hidden className="flex gap-2">
        {Array.from({ length: 6 }, (_, i) => {
          const current = focused && (i === value.length || (i === 5 && value.length === 6));
          return (
            <span
              key={i}
              className="grid h-12 flex-1 place-items-center rounded-[10px] border bg-[var(--l-field-bg)] text-[20px] font-bold text-[var(--l-ink)]"
              style={
                invalid
                  ? { borderColor: "var(--l-err)", boxShadow: current ? "0 0 0 3px color-mix(in oklab, var(--l-err) 18%, transparent)" : undefined }
                  : current
                    ? { borderColor: "var(--login-brand)", boxShadow: "0 0 0 3px color-mix(in oklab, var(--login-brand) 18%, transparent)" }
                    : { borderColor: "var(--l-field-bd)" }
              }
            >
              {value[i] ?? ""}
            </span>
          );
        })}
      </div>
      <input placeholder="123456"
        ref={inputRef}
        id="totpCode"
        aria-invalid={binding?.["aria-invalid"]}
        aria-describedby={binding?.["aria-describedby"]}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        aria-label="6-digit authenticator code"
        className="absolute inset-0 h-full w-full cursor-text bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent"
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          binding?.onBlur();
        }}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
    </div>
  );
}
