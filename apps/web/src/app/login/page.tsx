"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/neon-auth-client";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "setup">("login");
  const [name, setName] = useState("Owner");
  const [email, setEmail] = useState("owner@steady.local");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result =
        mode === "setup"
          ? await authClient.signUp.email({ email, password, name })
          : await authClient.signIn.email({ email, password });

      if (result.error) {
        setError(result.error.message ?? "Authentication failed");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="card w-full max-w-md space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-black">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Steady Access</h1>
            <p className="text-xs text-gray-400">Powered by Neon Auth</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-surfaceAlt p-1">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`rounded-md py-1.5 text-xs font-medium ${mode === "login" ? "bg-surface text-white" : "text-gray-400"}`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode("setup")}
            className={`rounded-md py-1.5 text-xs font-medium ${mode === "setup" ? "bg-surface text-white" : "text-gray-400"}`}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "setup" && (
            <div>
              <label className="mb-1 block text-xs text-gray-400">Name</label>
              <input
                type="text"
                required
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs text-gray-400">Email</label>
            <input
              type="email"
              required
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-gray-400">Password</label>
            <input
              type="password"
              required
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 characters"
            />
          </div>
          {error && <p className="text-xs text-red-400">{error}</p>}
          <button disabled={loading} type="submit" className="btn-primary w-full">
            {loading ? "Verifying..." : mode === "setup" ? "Create Account" : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
}
