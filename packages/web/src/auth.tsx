import { createContext, useContext, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthUser, CardValue } from "@pokerface/shared";
import { api, getToken, setToken } from "./api";

interface AuthCtx {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateDefaultDeck: (deck: CardValue[]) => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);
const ME_KEY = ["me"] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();

  const meQuery = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return (await api.me()).user;
      } catch {
        setToken(null);
        return null;
      }
    },
    enabled: !!getToken(),
  });

  const setUser = (user: AuthUser | null) => qc.setQueryData(ME_KEY, user);

  const loginMut = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => api.login(email, password),
    onSuccess: (r) => {
      setToken(r.token);
      setUser(r.user);
    },
  });
  const registerMut = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => api.register(email, password),
    onSuccess: (r) => {
      setToken(r.token);
      setUser(r.user);
    },
  });
  const deckMut = useMutation({
    mutationFn: (deck: CardValue[]) => api.setDefaultDeck(deck),
    onSuccess: (r) => setUser(r.user),
  });

  const value: AuthCtx = {
    user: meQuery.data ?? null,
    loading: !!getToken() && meQuery.isLoading,
    login: async (email, password) => {
      await loginMut.mutateAsync({ email, password });
    },
    register: async (email, password) => {
      await registerMut.mutateAsync({ email, password });
    },
    logout: () => {
      setToken(null);
      setUser(null);
      qc.clear();
    },
    updateDefaultDeck: async (deck) => {
      await deckMut.mutateAsync(deck);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
