import { TriangleAlertIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  ComingSoonBadge,
  FIELD_CLASS,
  FieldLabel,
  Hint,
  RecommendedBadge,
  StepHeading,
  SwitchRow,
} from "./parts";
import { MAX_PLAYERS_LIMIT, isUsername, validMaxPlayers, type WizardProps } from "./wizard";

export default function PlayersStep({ state, update }: WizardProps) {
  const owner = state.owner.trim();
  const ownerInvalid = owner !== "" && !isUsername(owner);
  const maxPlayersInvalid = !validMaxPlayers(state.maxPlayers);

  return (
    <>
      <StepHeading title="Who can join?">Decide who gets in and what they can do.</StepHeading>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="owner" optional>
            Your Minecraft username
          </FieldLabel>
          <Input
            id="owner"
            autoFocus
            maxLength={16}
            placeholder="Steve"
            spellCheck={false}
            autoComplete="off"
            value={state.owner}
            onChange={(e) => update({ owner: e.target.value })}
            aria-invalid={ownerInvalid}
            className={FIELD_CLASS}
          />
          <Hint className={cn(ownerInvalid && "text-red-soft")}>
            {ownerInvalid
              ? "3 to 16 letters, numbers or _, like in Minecraft."
              : "You'll be an operator (admin) on this server."}
          </Hint>
        </div>
        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="max-players">Max players</FieldLabel>
          <Input
            id="max-players"
            inputMode="numeric"
            maxLength={3}
            value={state.maxPlayers}
            onChange={(e) => update({ maxPlayers: e.target.value.replace(/\D/g, "") })}
            aria-invalid={maxPlayersInvalid}
            className={FIELD_CLASS}
          />
          <Hint className={cn(maxPlayersInvalid && "text-red-soft")}>
            {maxPlayersInvalid
              ? `Pick a number from 1 to ${MAX_PLAYERS_LIMIT}.`
              : "More players need more memory."}
          </Hint>
        </div>
      </div>

      <div className="bg-card rounded">
        <SwitchRow
          title="Whitelist"
          badge={<RecommendedBadge />}
          description="Only players you add can join. Add friends by username on the Players tab."
          checked={state.whitelist}
          onCheckedChange={(whitelist) => update({ whitelist })}
        />
        <SwitchRow
          title="Allow cracked players"
          description="Lets people without a paid Minecraft account join. Off by default."
          checked={state.cracked}
          onCheckedChange={(cracked) => update({ cracked })}
        >
          {state.cracked && (
            <div className="bg-amber-bg border-amber flex gap-3 rounded border-l-4 p-4">
              <TriangleAlertIcon className="text-amber mt-0.5 size-4.5 shrink-0" />
              <div className="flex flex-col gap-1.5 text-[13px] leading-normal text-[#f1e4c0]">
                <b className="text-amber-text font-extrabold">
                  Anyone can join with any username, including yours.
                </b>
                <span>
                  Usernames aren't checked with Mojang, so someone could join as “
                  {owner || "your name"}” and get your admin rights. The whitelist only checks
                  names, so it can't stop this either.
                </span>
                <span>
                  Only turn this on for people you trust, ideally with Local network only. Sets{" "}
                  <code className="font-mono text-xs">online-mode=false</code>.
                </span>
              </div>
            </div>
          )}
        </SwitchRow>
        <SwitchRow
          title="Allow Bedrock players"
          badge={<ComingSoonBadge />}
          description="Friends on phones, consoles and Bedrock for Windows can play with Java players. Installs Geyser and Floodgate. Paper and Fabric only."
          checked={false}
          onCheckedChange={() => {}}
          disabled
        />
      </div>
    </>
  );
}
