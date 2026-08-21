import { Link, useNavigate } from "react-router-dom";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { DECKS, type CardValue } from "@pokerface/shared";
import { useAuth } from "../auth";
import { api } from "../api";
import { DeckPicker } from "../components/DeckPicker";

const schema = z.object({
  name: z.string().trim().max(200),
  links: z.string().max(20_000),
  deck: z.array(z.string()).min(1),
});
type Form = z.infer<typeof schema>;

export function Landing() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const {
    register,
    control,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "Sprint planning",
      links: "",
      deck: (user?.defaultDeck ?? [...DECKS.fibonacci]) as CardValue[],
    },
  });

  const create = useMutation({
    mutationFn: (values: Form) => api.createRoom(values),
    onSuccess: ({ id }) => navigate(`/r/${id}`),
  });

  const onSubmit = handleSubmit((values) => create.mutate(values));

  return (
    <div className="page">
      <header className="topbar">
        <Link to="/" className="brand">
          🃏 pokerface
        </Link>
        <nav className="topbar-nav">
          {user ? (
            <>
              <Link to="/app" className="ghost">
                My sessions
              </Link>
              <button className="ghost" onClick={logout}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="ghost">
                Sign in
              </Link>
              <Link to="/register" className="primary sm">
                Create account
              </Link>
            </>
          )}
        </nav>
      </header>

      <main className="landing">
        <div className="hero">
          <h1>Plan the sprint, one link at a time.</h1>
          <p className="muted">
            Paste your Jira, Linear, or GitHub task links — each becomes a round. Invite the team,
            vote in real time, and move through the backlog together.
          </p>
        </div>

        <form className="card-panel wide" onSubmit={onSubmit}>
          <label>
            Session name
            <input placeholder="Sprint 42 planning" {...register("name")} />
          </label>

          <label>
            Task links <span className="muted">— one per line, each becomes a round</span>
            <textarea
              rows={6}
              placeholder={"https://your.atlassian.net/browse/PROJ-123\nhttps://linear.app/acme/issue/ENG-45\nUX review of the new onboarding"}
              {...register("links")}
            />
          </label>

          <span className="field-label">Card deck</span>
          <Controller
            control={control}
            name="deck"
            render={({ field }) => <DeckPicker value={field.value} onChange={field.onChange} />}
          />

          {create.isError && (
            <p className="error-text">
              {create.error instanceof Error ? create.error.message : "Could not create the session"}
            </p>
          )}

          <button className="primary" disabled={isSubmitting || create.isPending} type="submit">
            {create.isPending ? "Creating…" : "Start session →"}
          </button>

          <p className="muted small">
            {user ? (
              <>Saved to your account with full round history.</>
            ) : (
              <>
                Runs anonymously for 24 hours — no account needed.{" "}
                <Link to="/register">Create an account</Link> to save sessions and history.
              </>
            )}
          </p>
        </form>
      </main>
    </div>
  );
}
