import ProfilePauseControl from "./ProfilePauseControl";
import { trpc } from "@/lib/trpc";
import type { ProfileSelfPauseChange } from "@shared/profileSelfPause";

/** Kept outside the dashboard tabs, and mounted only after dashboard ownership is verified. */
export default function ProfilePausePanel({ email, token }: { email: string; token: string }) {
  const identity = { email, token };
  const utils = trpc.useUtils();
  const query = trpc.profileSelfPause.getState.useQuery(identity, {
    enabled: Boolean(email && token), retry: false, staleTime: 0,
    refetchOnWindowFocus: true, refetchInterval: 30000,
  });
  const change = trpc.profileSelfPause.change.useMutation({ retry: false });

  async function refresh() {
    const result = await query.refetch();
    if (result.error || !result.data) throw new Error("profile_state_unavailable");
  }
  async function apply(input: ProfileSelfPauseChange) {
    const saved = await change.mutateAsync({ ...identity, ...input });
    utils.profileSelfPause.getState.setData(identity, saved);
    // Persistence is already verified by the server. A background read failure is not a failed write.
    void Promise.all([
      utils.singles.getDashboard.invalidate(identity),
      utils.matchBoost.getMyStatus.invalidate(identity),
    ]).catch(() => undefined);
    return saved;
  }
  return <ProfilePauseControl state={query.data} isLoading={query.isLoading}
    isRefreshing={query.isFetching && !query.isLoading} loadError={!!query.error}
    onRefresh={refresh} onChange={apply} />;
}
