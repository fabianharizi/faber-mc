import { TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/api/errors";

/** Shown in place of content that failed to load. */
export default function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="border-destructive/40 bg-destructive/5 flex items-start gap-3 rounded-lg border p-4">
      <TriangleAlertIcon className="text-destructive mt-0.5 size-5 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">Something went wrong</p>
        <p className="text-muted-foreground mt-1 text-sm break-words">{errorMessage(error)}</p>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
