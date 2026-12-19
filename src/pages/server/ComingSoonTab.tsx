// Placeholder for tabs whose features arrive in later steps (see PLAN.md).
import { useServerTab } from "./context";

export default function ComingSoonTab({
  title,
  description,
}: {
  title: string | ((platform: string) => string);
  description: string;
}) {
  const { server } = useServerTab();
  const heading = typeof title === "function" ? title(server.platform) : title;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-16 text-center">
      <span className="bg-blue-bg rounded-sm px-2 py-0.75 text-[10px] font-extrabold tracking-[0.08em] text-[#bcd4ff] uppercase">
        Coming later
      </span>
      <h2 className="mt-4 text-2xl font-extrabold">{heading}</h2>
      <p className="text-muted-foreground mt-2">{description}</p>
    </div>
  );
}
