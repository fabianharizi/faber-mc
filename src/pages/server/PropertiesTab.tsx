// server.properties plus memory, Java and version settings.
// TODO(UI revamp part 6): rebuild to match docs/design/screens/05-server-properties.png.
import PropertiesEditor from "@/components/server/PropertiesEditor";
import ServerSetup from "@/components/server/ServerSetup";
import { useServerTab } from "./context";

export default function PropertiesTab() {
  const { server, runtime } = useServerTab();
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <PropertiesEditor id={server.id} status={runtime.status} />
      <ServerSetup server={server} status={runtime.status} />
    </div>
  );
}
