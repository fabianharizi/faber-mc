// server.properties, plus the memory, Java and version settings at the bottom.
import PropertiesEditor from "@/components/server/PropertiesEditor";
import ServerSetup from "@/components/server/ServerSetup";
import { useServerTab } from "./context";

export default function PropertiesTab() {
  const { server, runtime } = useServerTab();
  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-4">
      <PropertiesEditor server={server} status={runtime.status} />
      <ServerSetup server={server} status={runtime.status} />
    </div>
  );
}
