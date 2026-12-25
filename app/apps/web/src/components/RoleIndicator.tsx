import { Eye, Shield, ShieldCheck, UserRound, Users } from "lucide-react";
import { Chip } from "@kost/ui";

// The existing role resolver supplies the canonical UI role, independently of
// the translated label. Participant and custom labels use the neutral fallback.
const roleIcons = new Map([
  ["Administrator", ShieldCheck],
  ["Member", UserRound],
  ["Viewer", Eye],
  ["Group Manager", Users],
]);

export function RoleIndicator({
  role,
  label,
  variant = "inline",
}: {
  role: string;
  label: string;
  variant?: "inline" | "badge";
}) {
  const Icon = roleIcons.get(role) ?? Shield;
  const content = (
    <>
      <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
      <span>{label}</span>
    </>
  );
  return variant === "badge" ? (
    <Chip className="role-indicator">{content}</Chip>
  ) : (
    <span className="role-indicator">{content}</span>
  );
}
