// Lucian UX/UI Prompt #403 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#403
import React, { useEffect, useId, useRef, useState } from "react";
import "./lucian-403.css";

type LoginForm403Props = {
  setup?: boolean;
  initialError?: string;
  onSubmit: (cred: {
    username: string;
    password: string;
    totp?: string;
  }) => Promise<void>;
  onDone?: () => void;
};

export function LoginForm403({
  setup,
  initialError = "",
  onSubmit,
  onDone,
}: LoginForm403Props) {
  const uid = useId();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [focus, setFocus] = useState<"" | "user" | "pass" | "totp">("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [errField, setErrField] = useState<"" | "user" | "pass">("");
  const [shake, setShake] = useState<"" | "user" | "pass">("");
  const [msg, setMsg] = useState(initialError);
  const [live, setLive] = useState("");
  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    if (initialError) {
      setMsg(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    return () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, []);

  const rm =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function triggerError(field: "user" | "pass", text: string) {
    setErrField(field);
    setMsg(text);
    setShake("");
    requestAnimationFrame(() => {
      setShake(field);
      const target = field === "user" ? userRef.current : passRef.current;
      target?.focus({ preventScroll: true });
    });
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || ok || setup === undefined) return;
    setFocus("");
    if (!username.trim()) {
      triggerError("user", "请填写用户名");
      return;
    }
    if (!password) {
      triggerError("pass", "请填写密码");
      return;
    }
    if (setup && password.length < 10) {
      triggerError("pass", "密码至少 10 个字符");
      return;
    }
    setErrField("");
    setMsg("");
    setBusy(true);
    setLive("正在验证");
    const started = Date.now();
    try {
      await onSubmit({
        username: username.trim(),
        password,
        ...(needTotp && totp.trim() ? { totp: totp.trim() } : {}),
      });
      const minBusy = rm ? 80 : 320;
      const waitBusy = Math.max(0, minBusy - (Date.now() - started));
      if (waitBusy > 0) {
        await new Promise<void>((resolve) => {
          timers.current.push(window.setTimeout(resolve, waitBusy));
        });
      }
      setBusy(false);
      setOk(true);
      setLive(setup ? "已创建并进入" : "已登录");
      if (onDone) {
        timers.current.push(window.setTimeout(onDone, rm ? 160 : 950));
      }
    } catch (err: any) {
      setBusy(false);
      const text = err?.message || "登录失败，请重试";
      setLive(text);
      if (err?.code === "TOTP_REQUIRED" || err?.code === "TOTP_INVALID") {
        setNeedTotp(true);
        setMsg(text);
        return;
      }
      triggerError(/用户/.test(text) && !/密码/.test(text) ? "user" : "pass", text);
    }
  }

  const userId = `${uid}-u`;
  const passId = `${uid}-p`;
  const msgId = `${uid}-m`;
  const userUp = focus === "user" || !!username;
  const passUp = focus === "pass" || !!password;

  return (
    <div className="ux u403">
      <form className="u403-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div
          className={
            "u403-f" +
            (focus === "user" ? " is-f" : "") +
            (userUp ? " is-up" : "") +
            (errField === "user" ? " is-err" : "") +
            (shake === "user" ? " is-shake" : "")
          }
          onPointerDown={() => setFocus("user")}
        >
          <input
            ref={userRef}
            id={userId}
            name="username"
            className="u403-in"
            type="text"
            autoComplete="username"
            spellCheck={false}
            value={username}
            aria-invalid={errField === "user" ? "true" : undefined}
            aria-describedby={errField === "user" ? msgId : undefined}
            onFocus={() => setFocus("user")}
            onBlur={() => setFocus((cur) => (cur === "user" ? "" : cur))}
            onChange={(e) => {
              setUsername(e.target.value);
              if (errField === "user") {
                setErrField("");
                setMsg("");
              }
            }}
          />
          <label htmlFor={userId}>用户名</label>
        </div>
        <div
          className={
            "u403-f u403-pw" +
            (focus === "pass" ? " is-f" : "") +
            (passUp ? " is-up" : "") +
            (errField === "pass" ? " is-err" : "") +
            (shake === "pass" ? " is-shake" : "")
          }
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest(".u403-eye")) {
              setFocus("pass");
            }
          }}
        >
          <input
            ref={passRef}
            id={passId}
            name="password"
            className="u403-in"
            type={showPw ? "text" : "password"}
            autoComplete={setup ? "new-password" : "current-password"}
            value={password}
            aria-invalid={errField === "pass" ? "true" : undefined}
            aria-describedby={errField === "pass" ? msgId : undefined}
            onFocus={() => setFocus("pass")}
            onBlur={() => setFocus((cur) => (cur === "pass" ? "" : cur))}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errField === "pass") {
                setErrField("");
                setMsg("");
              }
            }}
          />
          <label htmlFor={passId}>密码</label>
          <button
            type="button"
            className="u403-eye"
            aria-label="显示密码"
            aria-pressed={showPw}
            onClick={() => setShowPw((v) => !v)}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <g className="lid">
                <path d="M2 10s3-5.2 8-5.2S18 10 18 10s-3 5.2-8 5.2S2 10 2 10z" />
                <circle cx="10" cy="10" r="2.4" />
              </g>
              <g className="lash">
                <path d="M3 10.4c2 2.4 4.4 3.4 7 3.4s5-1 7-3.4M6 13l-1 1.6M10 14v1.8M14 13l1 1.6" />
              </g>
            </svg>
          </button>
        </div>
        {needTotp && (
          <div
            className={
              "u403-f" +
              (focus === "totp" ? " is-f" : "") +
              (focus === "totp" || !!totp ? " is-up" : "")
            }
            onPointerDown={() => setFocus("totp")}
          >
            <input
              id={`${uid}-t`}
              name="totp"
              className="u403-in"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={totp}
              onFocus={() => setFocus("totp")}
              onBlur={() => setFocus((cur) => (cur === "totp" ? "" : cur))}
              onChange={(e) => setTotp(e.target.value)}
            />
            <label htmlFor={`${uid}-t`}>两步验证码</label>
          </div>
        )}
        <p
          id={msgId}
          className={"u403-msg" + (msg ? " is-on" : "")}
          role={msg ? "alert" : undefined}
          aria-live="polite"
        >
          {msg || "\u00a0"}
        </p>
        <button
          type="submit"
          className={
            "u403-go" + (busy ? " is-busy" : "") + (ok ? " is-ok" : "")
          }
          aria-busy={busy ? "true" : undefined}
          disabled={setup === undefined}
          data-rm={rm ? "1" : undefined}
        >
          <span>{setup ? "创建并进入" : "登录"}</span>
          <i aria-hidden="true" />
          <svg viewBox="0 0 22 22" aria-hidden="true">
            <path d="M5.5 11.5l4 4L17 7.5" />
          </svg>
        </button>
      </form>
      <p className="u403-live" role="status">
        {live}
      </p>
    </div>
  );
}
