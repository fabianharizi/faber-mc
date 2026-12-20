import SharingOptions from "@/components/sharing/SharingOptions";
import { SHARING_METHODS } from "@/components/sharing/methods";
import { StepHeading } from "./parts";
import type { WizardProps } from "./wizard";

export default function SharingStep({ state, update }: WizardProps) {
  const current = SHARING_METHODS.find((m) => m.id === state.sharing) ?? SHARING_METHODS[0];

  return (
    <>
      <StepHeading title="How will friends connect?">
        You can switch any time from the server page, even while it's running.
      </StepHeading>

      <SharingOptions value={state.sharing} onChange={(sharing) => update({ sharing })} />

      <div className="bg-card border-green flex flex-col gap-1 rounded border-l-4 p-4 text-[13px] leading-normal text-[#d8d8d8]">
        <b className="text-sm font-extrabold text-white">{current.next.title}</b>
        <span>{current.next.body}</span>
      </div>
    </>
  );
}
