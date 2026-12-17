import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowLeftIcon, CheckIcon, LoaderCircleIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import ErrorState from "@/components/ErrorState";
import PageHeader from "@/components/PageHeader";
import { errorMessage } from "@/api/errors";
import { useCreateServer, useVersions } from "@/api/queries";
import { PLATFORMS, type Platform } from "@/api/servers";
import { cn } from "@/lib/utils";

const MEMORY_OPTIONS_GB = [1, 2, 3, 4, 6, 8, 12, 16];
const DEFAULT_MEMORY_GB = 2;

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-medium">{title}</h2>
        {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default function CreateServerPage() {
  const navigate = useNavigate();
  const versions = useVersions();
  const createServer = useCreateServer();

  const [name, setName] = useState("");
  const [platform, setPlatform] = useState<Platform>("vanilla");
  // `null` = "use the newest version" until the user picks one.
  const [version, setVersion] = useState<string | null>(null);
  const [memoryGb, setMemoryGb] = useState(DEFAULT_MEMORY_GB);

  const selectedVersion = version ?? versions.data?.[0]?.id ?? "";
  const canSubmit = name.trim().length > 0 && selectedVersion !== "" && !createServer.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    createServer.mutate(
      { name, platform, mcVersion: selectedVersion, memoryMb: memoryGb * 1024 },
      {
        onSuccess: (server) => {
          toast.success(`Created “${server.name}”`);
          navigate(`/servers/${server.id}`, { replace: true });
        },
      },
    );
  }

  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-2 mb-4" asChild>
        <Link to="/servers">
          <ArrowLeftIcon />
          Servers
        </Link>
      </Button>
      <PageHeader title="New server" description="You can change all of this later." />

      <form onSubmit={submit} className="space-y-8">
        <Section title="Name">
          <Input
            autoFocus
            maxLength={48}
            placeholder="e.g. Survival with friends"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-md"
          />
        </Section>

        <Section title="Server type">
          <div role="radiogroup" className="grid gap-3 sm:grid-cols-3">
            {PLATFORMS.map((p) => {
              const selected = platform === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={!p.available}
                  onClick={() => setPlatform(p.id)}
                  className={cn(
                    "relative rounded-lg border p-4 text-left transition-colors",
                    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                    "disabled:cursor-not-allowed disabled:opacity-50",
                    selected ? "border-primary bg-accent" : "hover:border-foreground/20",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{p.name}</span>
                    {selected && <CheckIcon className="size-4" />}
                    {!p.available && <Badge variant="outline">Coming soon</Badge>}
                  </div>
                  <p className="text-muted-foreground mt-1 text-sm">{p.description}</p>
                </button>
              );
            })}
          </div>
        </Section>

        <Section title="Minecraft version" hint="Players need the same version to join.">
          {versions.error ? (
            <ErrorState error={versions.error} onRetry={() => versions.refetch()} />
          ) : (
            <Select
              value={selectedVersion}
              onValueChange={setVersion}
              disabled={versions.isPending}
            >
              <SelectTrigger className="w-56">
                <SelectValue placeholder={versions.isPending ? "Loading versions…" : "Pick one"} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {versions.data?.map((v, i) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.id}
                    {i === 0 && <span className="text-muted-foreground"> (latest)</span>}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Section>

        <Section
          title="Memory"
          hint="How much RAM the server may use. 2–4 GB is plenty for a few friends."
        >
          <Select value={String(memoryGb)} onValueChange={(v) => setMemoryGb(Number(v))}>
            <SelectTrigger className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MEMORY_OPTIONS_GB.map((gb) => (
                <SelectItem key={gb} value={String(gb)}>
                  {gb} GB
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Section>

        {createServer.error && (
          <p className="text-destructive text-sm">{errorMessage(createServer.error)}</p>
        )}

        <div className="flex gap-2">
          <Button type="submit" disabled={!canSubmit}>
            {createServer.isPending && <LoaderCircleIcon className="animate-spin" />}
            Create server
          </Button>
          <Button type="button" variant="ghost" asChild>
            <Link to="/servers">Cancel</Link>
          </Button>
        </div>
      </form>
    </>
  );
}
