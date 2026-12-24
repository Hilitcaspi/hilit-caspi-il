import { Redirect } from "wouter";

/** Retired payment experiment; use the existing server-backed guide checkout. */
export default function GuideTest() {
  return <Redirect to="/guide" replace />;
}
