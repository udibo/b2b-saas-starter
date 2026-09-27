import { SignInLink } from "@/components/sign-in-link.tsx";
import { Alert, Button } from "@/components/ui.tsx";

export function LoadError(
  { message, status, onRetry }: {
    message: string;
    status?: number | null;
    onRetry: () => void;
  },
) {
  return (
    <Alert variant="danger">
      <div className="flex flex-wrap items-center gap-3">
        <p>{message}</p>
        {status === 401
          ? <SignInLink className="font-medium underline underline-offset-2" />
          : (
            <Button type="button" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          )}
      </div>
    </Alert>
  );
}
