// Lucian UX/UI Prompt #403 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#403
import React, { useEffect, useId, useRef, useState } from "react";
import { BrandMark } from "../../lib/BrandMark";
import "./lucian-403.css";

type Login403Props = {
  base: string;
  onBaseChange: (next: string) => void;
  defaultUsername?: string;
  error?: string;
  errorCode?: string;
  busy?: boolean;
  onSubmit: (cred: {
    base: string;
    username: string;
    password: string;
    totp?: string;
  }) => Promise<boolean>;
  onDone?: () => void;
};

export function Login403({
  base,
  onBaseChange,
  defaultUsername = "",
  error = "",
  errorCode = "",
  busy = false,
  onSubmit,
  onDone,
}: Login403Props) {
  const uid = useId();
  const [username, setUsername] = useState(defaultUsername);
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [focus, setFocus] = useState<"" | "base" | "user" | "pass" | "totp">("");
  const [showPw, setShowPw] = useState(false);
  const [ok, setOk] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [errField, setErrField] = useState<"" | "base" | "user" | "pass">("");
  const [shake, setShake] = useState<"" | "base" | "user" | "pass">("");
  const [msg, setMsg] = useState(error);
  const [live, setLive] = useState("");
  const baseRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    };
  }, []);

  useEffect(() => {
    if (defaultUsername && !username) setUsername(defaultUsername);
  }, [defaultUsername]);

  useEffect(() => {
    if (errorCode === "TOTP_REQUIRED" || errorCode === "TOTP_INVALID") {
      setNeedTotp(true);
      if (error) setMsg(error);
      return;
    }
    if (!error) return;
    const field: "base" | "user" | "pass" = /地址|HTTP|连接|服务器|授权/.test(error)
      ? "base"
      : /用户/.test(error) && !/密码/.test(error)
        ? "user"
        : "pass";
    triggerError(field, error);
  }, [error, errorCode]);

  function triggerError(field: "base" | "user" | "pass", text: string) {
    setErrField(field);
    setMsg(text);
    setShake("");
    requestAnimationFrame(() => {
      setShake(field);
      const ref =
        field === "base" ? baseRef : field === "user" ? userRef : passRef;
      ref.current?.focus({ preventScroll: true });
    });
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || localBusy || ok) return;
    setFocus("");
    if (!base.trim()) {
      triggerError("base", "请填写服务器地址");
      return;
    }
    if (!username.trim()) {
      triggerError("user", "请填写用户名");
      return;
    }
    if (!password) {
      triggerError("pass", "请填写密码");
      return;
    }
    setErrField("");
    setMsg("");
    setLocalBusy(true);
    setLive("正在登录");
    const rm =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const started = Date.now();
    const success = await onSubmit({
      base: base.trim(),
      username: username.trim(),
      password,
      ...(needTotp && totp.trim() ? { totp: totp.trim() } : {}),
    });
    if (!success) {
      setLocalBusy(false);
      return;
    }
    const waitBusy = Math.max(0, (rm ? 80 : 320) - (Date.now() - started));
    if (waitBusy > 0) {
      await new Promise<void>((resolve) => {
        timers.current.push(window.setTimeout(resolve, waitBusy));
      });
    }
    setLocalBusy(false);
    setOk(true);
    setLive("已登录");
    if (onDone) {
      timers.current.push(window.setTimeout(onDone, rm ? 160 : 950));
    }
  }

  const baseId = `${uid}-b`;
  const userId = `${uid}-u`;
  const passId = `${uid}-p`;
  const msgId = `${uid}-m`;

  return (
    <div className="login u403-ext">
      <div className="u403-stage">
        <h2>
          <BrandMark size={22} />
          CloudBookmark
        </h2>
        <div className="ux u403">
          <form
            className="u403-form"
            onSubmit={(e) => void handleSubmit(e)}
            noValidate
          >
            <div
              className={
                "u403-f" +
                (focus === "base" ? " is-f" : "") +
                (focus === "base" || !!base ? " is-up" : "") +
                (errField === "base" ? " is-err" : "") +
                (shake === "base" ? " is-shake" : "")
              }
              onPointerDown={() => setFocus("base")}
            >
              <input
                ref={baseRef}
                id={baseId}
                className="u403-in"
                type="url"
                spellCheck={false}
                value={base}
                aria-invalid={errField === "base" ? "true" : undefined}
                aria-describedby={errField === "base" ? msgId : undefined}
                onFocus={() => setFocus("base")}
                onBlur={() => setFocus((cur) => (cur === "base" ? "" : cur))}
                onChange={(e) => {
                  onBaseChange(e.target.value);
                  if (errField === "base") {
                    setErrField("");
                    setMsg("");
                  }
                }}
              />
              <label htmlFor={baseId}>服务器地址</label>
            </div>
            <div
              className={
                "u403-f" +
                (focus === "user" ? " is-f" : "") +
                (focus === "user" || !!username ? " is-up" : "") +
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
                (focus === "pass" || !!password ? " is-up" : "") +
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
                autoComplete="current-password"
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
                "u403-go" +
                (busy || localBusy ? " is-busy" : "") +
                (ok ? " is-ok" : "")
              }
              aria-busy={busy || localBusy ? "true" : undefined}
              disabled={busy || localBusy || ok}
            >
              <span>登录书签库</span>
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
      </div>
    </div>
  );
}
