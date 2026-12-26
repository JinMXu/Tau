import { useCallback, useEffect, useState } from "react";
import type { MessageCatalog } from "../i18n";
import { llamaLoad, llamaModels, llamaUnload } from "../pi";
import { RefreshIcon, TerminalIcon, TrashIcon } from "../icons";
import { Modal } from "./Modal";
import { Button } from "./motion/button";
import { Input } from "./motion/input";
import { Loader } from "./motion/loader";

const INPUT_CLS = {
	field: "h-9 rounded-lg bg-input",
	input: "text-[13px] leading-5",
};

/** `/llama` equivalent: manage models on a llama.cpp router server. */
export function LlamaDialog({
	open,
	url,
	t,
	onClose,
}: {
	open: boolean;
	url: string;
	t: MessageCatalog;
	onClose: () => void;
}) {
	const [models, setModels] = useState<string[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busyName, setBusyName] = useState<string | null>(null);
	const [loadName, setLoadName] = useState("");
	const [connected, setConnected] = useState(false);

	const refresh = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const ids = await llamaModels(url);
			setModels(ids);
			setConnected(true);
		} catch (e) {
			setModels([]);
			setConnected(false);
			setError(String(e));
		} finally {
			setLoading(false);
		}
	}, [url]);

	useEffect(() => {
		if (open) {
			setLoadName("");
			void refresh();
		}
	}, [open, refresh]);

	if (!open) return null;

	const load = async () => {
		const name = loadName.trim();
		if (!name || busyName) return;
		setBusyName(name);
		setError(null);
		try {
			await llamaLoad(url, name);
			setLoadName("");
			await refresh();
		} catch (e) {
			setError(String(e));
		} finally {
			setBusyName(null);
		}
	};

	const unload = async (name: string) => {
		if (busyName) return;
		setBusyName(name);
		setError(null);
		try {
			await llamaUnload(url, name);
			await refresh();
		} catch (e) {
			setError(String(e));
		} finally {
			setBusyName(null);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={t.llama.title}
			closeLabel={t.app.close}
			className="llama-dialog"
			headerActions={
				<div className="tree-dialog-header-actions">
					<span className={`llama-status-pill ${connected ? "on" : ""}`}>
						<span className="dot-status" />
						<span>{connected ? t.llama.connected : t.llama.disconnected}</span>
					</span>
					<Button
						variant="ghost"
						size="icon"
						className="size-7 shrink-0 rounded-full"
						title={t.llama.refresh}
						aria-label={t.llama.refresh}
						disabled={loading}
						onClick={() => void refresh()}
					>
						<RefreshIcon size={13} className={loading ? "beui-spin" : undefined} />
					</Button>
				</div>
			}
		>
			<p className="extension-message mono text-xs">{url}</p>
			{error && <div className="error-banner mb-2.5 rounded-lg">{error}</div>}
			<div className="llama-models">
				<div className="llama-models-label">{t.llama.loaded}</div>
				{loading ? (
					<div className="llama-empty">
						<Loader variant="spinner" size={14} label={t.settings.loading} />
						<span>{t.settings.loading}</span>
					</div>
				) : models.length === 0 ? (
					<div className="llama-empty">{t.llama.noModels}</div>
				) : (
					models.map((m) => (
						<div className="llama-model-row" key={m}>
							<TerminalIcon size={13} />
							<span className="mono llama-model-name" title={m}>
								{m}
							</span>
							<Button
								variant="ghost"
								size="icon"
								className="size-6"
								title={t.llama.unload}
								aria-label={t.llama.unload}
								disabled={busyName !== null}
								onClick={() => void unload(m)}
							>
								{busyName === m ? <Loader variant="spinner" size={12} /> : <TrashIcon size={12} />}
							</Button>
						</div>
					))
				)}
			</div>
			<div className="llama-load-row">
				<Input
					className="flex-1"
					classNames={INPUT_CLS}
					value={loadName}
					placeholder={t.llama.loadPlaceholder}
					disabled={busyName !== null}
					onChange={setLoadName}
					onKeyDown={(e) => {
						if (e.key === "Enter") void load();
					}}
				/>
				<Button
					variant="primary"
					size="sm"
					className="h-9 shrink-0 rounded-lg px-4"
					disabled={!loadName.trim() || busyName !== null}
					onClick={() => void load()}
				>
					{busyName ? (
						<Loader variant="spinner" size={13} className="text-primary-foreground" />
					) : null}
					<span>{t.llama.load}</span>
				</Button>
			</div>
			<p className="settings-hint">{t.llama.hint}</p>
		</Modal>
	);
}
