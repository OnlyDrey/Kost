import { useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Check, Search } from "lucide-react";

export interface UserNameSource {
  id?: string;
  name?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  username?: string;
}

/**
 * Composes a user's full display name from structured parts (first, optional middle, last),
 * falling back to `name` or `username` when structured parts are absent.
 */
export function composeFullName(user: UserNameSource): string {
  const parts = [user.firstName, user.middleName, user.lastName]
    .map((part) => (part ?? "").trim())
    .filter(Boolean);
  if (parts.length > 0) return parts.join(" ");
  const fallback = (user.name ?? "").trim();
  if (fallback) return fallback;
  return (user.username ?? "").trim();
}

/**
 * Extracts a user's first name for compact everyday contexts.
 */
export function getFirstName(user: UserNameSource): string {
  const explicit = (user.firstName ?? "").trim();
  if (explicit) return explicit;
  const raw = (user.name ?? "").trim();
  if (raw) return raw.split(/\s+/)[0] ?? raw;
  return (user.username ?? "").trim();
}

/**
 * Formats an optional username and role/secondary text consistently:
 * - Both username & role -> ["@username", "Role"]
 * - Username only        -> ["@username"]
 * - Role only            -> ["Role"]
 * - Neither              -> []
 * Never emits an empty "@" or dangling separator.
 */
export function formatUserIdentityParts(options: {
  username?: string | null;
  role?: string | null;
  extra?: string | null;
  showUsername?: boolean;
  showRole?: boolean;
}): { usernameText: string; roleText: string; extraText: string; parts: string[] } {
  const cleanUsername = (options.username ?? "").trim().replace(/^@+/, "");
  const usernameText =
    options.showUsername !== false && cleanUsername ? `@${cleanUsername}` : "";
  const cleanRole = (options.role ?? "").trim();
  const roleText = options.showRole !== false && cleanRole ? cleanRole : "";
  const extraText = (options.extra ?? "").trim();
  const parts = [usernameText, roleText, extraText].filter(Boolean);
  return { usernameText, roleText, extraText, parts };
}

/**
 * Builds deterministic, progressively disambiguated short display names for a list of users:
 * 1. Unique first name -> "Aksel"
 * 2. Duplicate first name -> "Aksel N." (initial of last name, or middle name if last is absent)
 * 3. Still ambiguous -> "Aksel Nordås" (first + last) -> full name -> "Full Name (@username)"
 */
export function buildDisambiguatedShortNames<
  T extends UserNameSource & { id: string },
>(users: readonly T[]): Map<string, string> {
  const result = new Map<string, string>();
  const byFirst = new Map<string, T[]>();

  for (const user of users) {
    const first = getFirstName(user);
    const key = first.toLocaleLowerCase();
    const bucket = byFirst.get(key) ?? [];
    bucket.push(user);
    byFirst.set(key, bucket);
  }

  for (const bucket of byFirst.values()) {
    if (bucket.length === 1) {
      const only = bucket[0]!;
      result.set(only.id, getFirstName(only) || composeFullName(only));
      continue;
    }

    // Step 2: First name + surname (or middle name) initial
    const initialCandidates = new Map<string, T[]>();
    for (const user of bucket) {
      const first = getFirstName(user);
      const last = (user.lastName ?? "").trim();
      const middle = (user.middleName ?? "").trim();
      const extra = last || middle;
      const candidate = extra
        ? `${first} ${Array.from(extra)[0]!.toLocaleUpperCase()}.`
        : composeFullName(user);
      const key = candidate.toLocaleLowerCase();
      const list = initialCandidates.get(key) ?? [];
      list.push(user);
      initialCandidates.set(key, list);
      result.set(user.id, candidate);
    }

    // Step 3: Resolve remaining collisions with first + last, then full name, then username
    for (const colliding of initialCandidates.values()) {
      if (colliding.length <= 1) continue;
      const fullCandidates = new Map<string, T[]>();
      for (const user of colliding) {
        const first = getFirstName(user);
        const last = (user.lastName ?? "").trim();
        const candidate = last ? `${first} ${last}` : composeFullName(user);
        const key = candidate.toLocaleLowerCase();
        const list = fullCandidates.get(key) ?? [];
        list.push(user);
        fullCandidates.set(key, list);
        result.set(user.id, candidate);
      }

      for (const stillColliding of fullCandidates.values()) {
        if (stillColliding.length <= 1) continue;
        const exactFullCounts = new Map<string, number>();
        for (const user of stillColliding) {
          const full = composeFullName(user);
          const key = full.toLocaleLowerCase();
          exactFullCounts.set(key, (exactFullCounts.get(key) ?? 0) + 1);
          result.set(user.id, full);
        }
        for (const user of stillColliding) {
          const full = composeFullName(user);
          if (
            (exactFullCounts.get(full.toLocaleLowerCase()) ?? 0) > 1 &&
            user.username
          ) {
            result.set(user.id, `${full} (@${user.username})`);
          }
        }
      }
    }
  }

  return result;
}

/**
 * Computes 1–2 uppercase initials for a user avatar fallback.
 */
export function getUserInitials(user: UserNameSource | string): string {
  const source: UserNameSource =
    typeof user === "string" ? { name: user } : user;
  const first = (source.firstName ?? "").trim();
  const last = (source.lastName ?? "").trim();
  if (first && last) {
    return `${Array.from(first)[0] ?? ""}${Array.from(last)[0] ?? ""}`.toLocaleUpperCase();
  }
  const full = composeFullName(source);
  const tokens = full.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    return `${Array.from(tokens[0]!)[0] ?? ""}${Array.from(tokens[tokens.length - 1]!)[0] ?? ""}`.toLocaleUpperCase();
  }
  return Array.from(full).slice(0, 2).join("").toLocaleUpperCase() || "?";
}

export type UserAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

export function UserAvatar({
  user,
  name,
  src,
  size = "md",
  interactive = false,
  onClick,
  ariaLabel,
  badge,
  className,
}: {
  user?: UserNameSource;
  name?: string;
  src?: string | null;
  size?: UserAvatarSize;
  interactive?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
  badge?: ReactNode;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const resolvedName = user ? composeFullName(user) : (name ?? "");
  const initials = user ? getUserInitials(user) : getUserInitials(resolvedName);
  const showImg = Boolean(src && !imgFailed);
  const sizeClass = `user-avatar-${size}`;

  const content = (
    <>
      <span className={`user-avatar-circle ${sizeClass}`}>
        {showImg ? (
          <img
            src={src!}
            alt=""
            className="user-avatar-img"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span className="user-avatar-initials" aria-hidden="true">
            {initials}
          </span>
        )}
      </span>
      {badge && (
        <span className="user-avatar-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </>
  );

  if (interactive || onClick) {
    return (
      <button
        type="button"
        className={`user-avatar user-avatar-interactive ${sizeClass}${className ? ` ${className}` : ""}`}
        onClick={onClick}
        aria-label={ariaLabel || resolvedName}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      className={`user-avatar ${sizeClass}${className ? ` ${className}` : ""}`}
      aria-hidden={ariaLabel ? undefined : "true"}
      aria-label={ariaLabel}
    >
      {content}
    </span>
  );
}

export function UserDisplayName({
  user,
  format = "short",
  shortName,
  className,
}: {
  user: UserNameSource;
  format?: "first" | "full" | "short";
  shortName?: string;
  className?: string;
}) {
  const fullName = composeFullName(user);
  const display =
    format === "full"
      ? fullName
      : format === "first"
        ? getFirstName(user) || fullName
        : shortName || getFirstName(user) || fullName;
  const showTooltip = fullName && display !== fullName;

  return (
    <span className={className} title={showTooltip ? fullName : undefined}>
      {display}
    </span>
  );
}

export function UserIdentity({
  user,
  avatarSrc,
  avatarSize = "sm",
  avatarStatus,
  nameFormat = "full",
  shortName,
  showUsername = false,
  showRole = true,
  role,
  secondary,
  badge,
  wrap = false,
  className,
}: {
  user: UserNameSource;
  avatarSrc?: string | null;
  avatarSize?: UserAvatarSize;
  /** Optional interactive overlay, outside the decorative avatar's aria-hidden tree. */
  avatarStatus?: ReactNode;
  nameFormat?: "first" | "full" | "short";
  shortName?: string;
  showUsername?: boolean;
  showRole?: boolean;
  role?: string;
  secondary?: ReactNode;
  badge?: ReactNode;
  wrap?: boolean;
  className?: string;
}) {
  const { usernameText, roleText } = formatUserIdentityParts({
    username: user.username,
    role,
    showUsername,
    showRole,
  });

  const avatar = <UserAvatar user={user} src={avatarSrc} size={avatarSize} />;
  const secondaryNodes: ReactNode[] = [];
  if (usernameText) secondaryNodes.push(<span key="u">{usernameText}</span>);
  if (roleText) secondaryNodes.push(<span key="r">{roleText}</span>);
  if (secondary) secondaryNodes.push(<span key="s">{secondary}</span>);

  return (
    <div
      className={`user-identity${wrap ? " user-identity-wrap" : ""}${className ? ` ${className}` : ""}`}
    >
      {avatarStatus ? (
        <span className="user-identity-avatar">
          {avatar}
          {avatarStatus}
        </span>
      ) : avatar}
      <div className="user-identity-text">
        <div className="user-identity-primary">
          <strong className="user-identity-name">
            <UserDisplayName
              user={user}
              format={nameFormat}
              shortName={shortName}
            />
          </strong>
          {badge}
        </div>
        {secondaryNodes.length > 0 && (
          <small className="user-identity-secondary muted">
            {secondaryNodes.map((node, index) => (
              <span key={index} className="user-identity-secondary-segment">
                {index > 0 && (
                  <span className="user-identity-sep" aria-hidden="true">
                    {" "}
                    ·{" "}
                  </span>
                )}
                {node}
              </span>
            ))}
          </small>
        )}
      </div>
    </div>
  );
}

export interface UserPickerOption extends UserNameSource {
  id: string;
  avatarSrc?: string | null;
  role?: string;
  meta?: string;
}

export function UserPicker({
  users,
  selectedIds,
  onChange,
  mode = "multi",
  label,
  searchPlaceholder,
  emptyLabel,
  showSearch,
  showSearchThreshold = 5,
  formatCount,
  showUsername = true,
  showRole = true,
  minSelected = 0,
  maxHeight = 260,
  className,
}: {
  users: readonly UserPickerOption[];
  selectedIds: readonly string[];
  onChange: (nextIds: string[]) => void;
  mode?: "multi" | "single";
  label?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
  showSearch?: boolean;
  showSearchThreshold?: number;
  formatCount?: (selected: number, total: number) => string;
  showUsername?: boolean;
  showRole?: boolean;
  minSelected?: number;
  maxHeight?: number;
  className?: string;
}) {
  const groupId = useId();
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const shouldShowSearch = showSearch ?? users.length >= showSearchThreshold;

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return users;
    return users.filter((u) => {
      const hay = [
        composeFullName(u),
        u.username ? `@${u.username}` : "",
        u.role ?? "",
        u.meta ?? "",
      ]
        .join(" ")
        .toLocaleLowerCase();
      return hay.includes(q);
    });
  }, [users, query]);

  const toggle = (id: string) => {
    if (mode === "single") {
      onChange([id]);
      return;
    }
    const isSelected = selectedSet.has(id);
    if (isSelected) {
      if (selectedIds.length <= minSelected) return;
      onChange(selectedIds.filter((item) => item !== id));
    } else {
      onChange([...selectedIds, id]);
    }
  };

  return (
    <div className={`user-picker${className ? ` ${className}` : ""}`}>
      {(label || formatCount) && (
        <div className="user-picker-header">
          {label && <span className="user-picker-label">{label}</span>}
          {formatCount && (
            <span className="user-picker-count muted">
              {formatCount(selectedIds.length, users.length)}
            </span>
          )}
        </div>
      )}
      {shouldShowSearch && (
        <div className="user-picker-search">
          <Search
            size={15}
            className="user-picker-search-icon"
            aria-hidden="true"
          />
          <input
            type="search"
            className="input user-picker-search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder ?? ""}
            aria-label={searchPlaceholder ?? label}
          />
        </div>
      )}
      <div
        className="user-picker-list"
        role={mode === "single" ? "radiogroup" : "group"}
        aria-label={label}
        style={{ maxHeight }}
      >
        {filtered.length === 0 ? (
          <div className="user-picker-empty muted" role="status">
            {emptyLabel ?? "—"}
          </div>
        ) : (
          filtered.map((user) => {
            const checked = selectedSet.has(user.id);
            const fullName = composeFullName(user);
            const resolvedRole = user.role ?? user.meta;
            const { usernameText, roleText } = formatUserIdentityParts({
              username: user.username,
              role: resolvedRole,
              showUsername,
              showRole,
            });
            const secondaryParts = [usernameText, roleText].filter(Boolean);
            return (
              <label
                key={user.id}
                className={`user-picker-row${checked ? " is-selected" : ""}`}
                data-user-id={user.id}
              >
                <input
                  type={mode === "single" ? "radio" : "checkbox"}
                  name={mode === "single" ? groupId : undefined}
                  className="user-picker-native-input"
                  checked={checked}
                  onChange={() => toggle(user.id)}
                />
                <UserAvatar user={user} src={user.avatarSrc} size="sm" />
                <span className="user-picker-identity">
                  <strong className="user-picker-name">{fullName}</strong>
                  {secondaryParts.length > 0 && (
                    <small className="user-picker-secondary muted">
                      {secondaryParts.map((part, index) => (
                        <span
                          key={index}
                          className="user-identity-secondary-segment"
                        >
                          {index > 0 && (
                            <span
                              className="user-identity-sep"
                              aria-hidden="true"
                            >
                              {" "}
                              ·{" "}
                            </span>
                          )}
                          <span>{part}</span>
                        </span>
                      ))}
                    </small>
                  )}
                </span>
                <span className="user-picker-check" aria-hidden="true">
                  {checked && <Check size={14} strokeWidth={3} />}
                </span>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
