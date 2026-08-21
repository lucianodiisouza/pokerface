import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "../auth";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(8, "At least 8 characters"),
});
type Form = z.infer<typeof schema>;

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { login, register: registerUser } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const isRegister = mode === "register";

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Form>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setServerError(null);
    try {
      if (isRegister) await registerUser(email, password);
      else await login(email, password);
      navigate("/app");
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Something went wrong");
    }
  });

  return (
    <div className="center">
      <form className="card-panel" onSubmit={onSubmit} noValidate>
        <Link to="/" className="brand">
          🃏 pokerface
        </Link>
        <h1>{isRegister ? "Create your account" : "Welcome back"}</h1>
        <p className="muted">
          {isRegister
            ? "Accounts let facilitators save sessions and keep round history."
            : "Sign in to plan ahead and review past sessions."}
        </p>

        <label>
          Email
          <input type="email" autoFocus placeholder="you@team.com" {...register("email")} />
          {errors.email && <span className="error-text">{errors.email.message}</span>}
        </label>
        <label>
          Password
          <input
            type="password"
            placeholder={isRegister ? "At least 8 characters" : "Your password"}
            {...register("password")}
          />
          {errors.password && <span className="error-text">{errors.password.message}</span>}
        </label>

        {serverError && <p className="error-text">{serverError}</p>}

        <button className="primary" disabled={isSubmitting} type="submit">
          {isSubmitting ? "…" : isRegister ? "Create account" : "Sign in"}
        </button>

        <p className="muted small">
          {isRegister ? (
            <>
              Already have an account? <Link to="/login">Sign in</Link>
            </>
          ) : (
            <>
              New here? <Link to="/register">Create an account</Link>
            </>
          )}
        </p>
      </form>
    </div>
  );
}
