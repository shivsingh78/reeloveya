"use client";
import { useState } from "react";
import { Alert, api, Label, Title } from "@/components/ui";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg("");
    try { await api("/api/auth/login", { method: "POST", body: { email, password } }); location.assign("/"); }
    catch (err: any) { setMsg(err.message); }
  }
  return (
    <div className="max-w-sm">
      <Title title="Sign in" sub="Accounts are created by your administrator." />
      <form onSubmit={submit} className="card space-y-3">
        <Label text="Email"><input className="field" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></Label>
        <Label text="Password"><input className="field" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></Label>
        <Alert>{msg}</Alert>
        <button className="btn btn-primary w-full">Sign in</button>
      </form>
    </div>
  );
}
