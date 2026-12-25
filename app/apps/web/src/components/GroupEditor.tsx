import { useMemo, useState } from "react";
import { Check, Lock, Users, X } from "lucide-react";
import type { Group, Person } from "@kost/contracts";
import { Button, Field, Input, UserPicker, type UserPickerOption } from "@kost/ui";

export function GroupEditor({
  initial,
  people,
  currentParticipantId,
  profileAvatar,
  roleLabel,
  t,
  onSave,
  onClose,
}: {
  initial: Group;
  people: readonly Person[];
  currentParticipantId: string;
  profileAvatar?: string;
  roleLabel: (role: string) => string;
  t: (nb: string, en: string) => string;
  onSave: (group: Group) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [isPrivate, setIsPrivate] = useState(initial.private);
  const [members, setMembers] = useState<string[]>(initial.members);
  const [error, setError] = useState("");

  const userOptions: UserPickerOption[] = useMemo(
    () =>
      people.map((p) => ({
        id: p.id,
        name: p.name,
        firstName: p.firstName,
        middleName: p.middleName,
        lastName: p.lastName,
        username: p.username,
        avatarSrc: p.id === currentParticipantId ? profileAvatar : undefined,
        role: roleLabel(p.role),
      })),
    [people, currentParticipantId, profileAvatar, roleLabel],
  );

  return (
    <form
      className="registration-form group-editor-form"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) {
          setError(t("Kontroller feltet: Navn", "Check field: Name"));
          return;
        }
        setError("");
        onSave({
          ...initial,
          name: trimmed,
          private: isPrivate,
          members,
        });
      }}
    >
      <div className="registration-fields group-editor-fields">
        <div className="group-editor-section form-wide">
          <Field label={t("Navn", "Name")}>
            <Input
              required
              aria-label={t("Navn", "Name")}
              placeholder={t("F.eks. Felles husholdning", "e.g. Shared household")}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError("");
              }}
            />
          </Field>
        </div>

        <section
          className="group-privacy-card form-wide"
          aria-labelledby="group-privacy-heading"
        >
          <div className="group-privacy-head">
            <span className="group-privacy-icon" aria-hidden="true">
              <Lock size={16} />
            </span>
            <div className="group-privacy-copy">
              <strong id="group-privacy-heading">
                {t("Privat gruppe", "Private group")}
              </strong>
              <p className="muted">
                {isPrivate
                  ? t(
                      "Innsyn i gruppens økonomi er begrenset i henhold til tilgangsreglene.",
                      "Access to the group's finances is restricted according to its access rules.",
                    )
                  : t(
                      "Gruppen er tilgjengelig i henhold til husholdningens tilgangsregler.",
                      "The group is accessible according to the household's access rules.",
                    )}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isPrivate}
              aria-labelledby="group-privacy-heading"
              className={`kost-switch${isPrivate ? " is-checked" : ""}`}
              onClick={() => setIsPrivate((prev) => !prev)}
            >
              <span className="kost-switch-thumb" aria-hidden="true" />
            </button>
          </div>
        </section>

        <section
          className="group-members-section form-wide"
          aria-labelledby="group-members-heading"
        >
          <div className="group-section-title-row">
            <span className="group-section-title" id="group-members-heading">
              <Users size={15} aria-hidden="true" />
              {t("Medlemmer", "Members")}
            </span>
            <span className="user-picker-count muted">
              {t(
                `${members.length} av ${userOptions.length} valgt`,
                `${members.length} of ${userOptions.length} selected`,
              )}
            </span>
          </div>
          <UserPicker
            users={userOptions}
            selectedIds={members}
            onChange={setMembers}
            mode="multi"
            showUsername
            showRole
            searchPlaceholder={t("Søk medlemmer…", "Search members…")}
            emptyLabel={t("Ingen brukere funnet", "No users found")}
            maxHeight={260}
          />
        </section>

        {error && (
          <p role="alert" className="negative form-wide">
            {error}
          </p>
        )}
      </div>
      <div className="form-actions">
        <Button onClick={onClose}>
          <X size={17} />
          {t("Avbryt", "Cancel")}
        </Button>
        <Button tone="primary" type="submit">
          <Check size={17} />
          {t("Lagre", "Save")}
        </Button>
      </div>
    </form>
  );
}
