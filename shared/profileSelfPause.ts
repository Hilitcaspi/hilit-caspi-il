export type ProfileSelfPauseAction = "pause" | "resume";

/** Safe for the personal area: no identity, questionnaire, staff note or payment data. */
export type ProfileSelfPauseState = {
  status: "active" | "self_paused" | "inactive";
  canPause: boolean;
  canResume: boolean;
  reason:
    | "incomplete"
    | "not_eligible"
    | "not_self_paused"
    | "state_changed"
    | null;
  /** Opaque concurrency token, not a credential. */
  revision: string;
};

export type ProfileSelfPauseChange = {
  action: ProfileSelfPauseAction;
  expectedRevision: string;
  operationId: string;
  confirmation: true;
};
