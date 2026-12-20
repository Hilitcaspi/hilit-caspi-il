import PersonalMatchmakingCandidates, {
  type PersonalMatchmakingCandidatesProps,
} from "./PersonalMatchmakingCandidates";

export type ClickMemberWorkspaceProps = PersonalMatchmakingCandidatesProps;

/** Compatibility wrapper for a single private Click member notebook. */
export default function ClickMemberWorkspace(props: ClickMemberWorkspaceProps) {
  return <PersonalMatchmakingCandidates {...props} />;
}
