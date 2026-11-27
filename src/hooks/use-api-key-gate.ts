import { useCallback, useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { authSetKey, authStatus, type AuthProviderStatus } from "../pi";

/**
 * Chat-time API key gate: before dispatching a prompt, verifies the active
 * model's provider has a stored credential; if missing, opens the in-chat
 * ApiKeyDialog and resolves all concurrent callers once saved or canceled.
 */
export function useApiKeyGate({
	model,
	t,
	toast,
	setApiKeyDialog,
}: {
	model: string;
	t: MessageCatalog;
	toast: (msg: string) => void;
	setApiKeyDialog: (dialog: { provider: string } | null) => void;
}) {
	const [, setAuthProviders] = useState<AuthProviderStatus[]>([]);
	const apiKeyResolversRef = useRef<((saved: boolean) => void)[]>([]);

	const ensureProviderKey = useCallback(async (): Promise<boolean> => {
		if (!model) return true;
		const slash = model.indexOf("/");
		const provider = slash > 0 ? model.slice(0, slash) : "";
		if (!provider) return true;
		let statuses: AuthProviderStatus[];
		try {
			statuses = await authStatus();
			setAuthProviders(statuses);
		} catch {
			return true; // cannot check — let pi surface the error
		}
		if (statuses.some((s) => s.provider === provider && s.hasKey)) {
			return true;
		}
		return new Promise<boolean>((resolve) => {
			apiKeyResolversRef.current.push(resolve);
			setApiKeyDialog({ provider });
		});
	}, [model, setApiKeyDialog]);

	const handleApiKeySave = useCallback(
		async (provider: string, key: string) => {
			await authSetKey(provider, key);
			setAuthProviders(await authStatus());
			const resolvers = apiKeyResolversRef.current;
			apiKeyResolversRef.current = [];
			for (const r of resolvers) r(true);
			setApiKeyDialog(null);
			toast(t.keyDialog.saved);
		},
		[t, toast, setApiKeyDialog],
	);

	const handleApiKeyCancel = useCallback(() => {
		const resolvers = apiKeyResolversRef.current;
		apiKeyResolversRef.current = [];
		for (const r of resolvers) r(false);
		setApiKeyDialog(null);
	}, [setApiKeyDialog]);

	return { ensureProviderKey, handleApiKeySave, handleApiKeyCancel };
}
