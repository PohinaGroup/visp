import {
	type ChangeEvent,
	Fragment,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import "./App.css";

type CaptionStyle = "Karaoke" | "Hormozi" | "TikTok Basic" | "Minimal";
type Language = "English" | "Finnish";
type Word = {
	id: number;
	text: string;
	start: number;
	end: number;
	emphasis: number;
	group: number;
};

type Project = {
	id: string;
	title: string;
	language: "en" | "fi";
	state: "uploading" | "processing" | "ready" | "failed";
	document: {
		words: Array<Omit<Word, "id"> & { id: string }>;
		style: CaptionStyle;
		intensity: number;
		hook: string;
		captionY: number;
	};
};

const apiUrl = import.meta.env.VITE_API_URL ?? "https://visp-stream.com";
const signInUrl = `${apiUrl}/login?redirect=/api/typography/open`;

/** The server's refusals (gate, wrong state, limits) are worth showing as-is. */
async function refusalMessage(response: Response, fallback: string) {
	if (response.status === 403)
		return "Typography is part of VISP Plus. Upgrade on your VISP dashboard.";
	if (response.status !== 409 && response.status !== 429) return fallback;
	const result = (await response.json().catch(() => ({}))) as {
		error?: string;
	};
	if (result.error && result.error !== "Too many requests") return result.error;
	return response.status === 429
		? "Too many requests. Try again in a little while."
		: fallback;
}

const seedWords: Word[] = [
	{ id: 1, text: "I", start: 3.02, end: 3.18, emphasis: 0, group: 0 },
	{ id: 2, text: "think", start: 3.2, end: 3.42, emphasis: 0, group: 0 },
	{ id: 3, text: "the", start: 3.45, end: 3.56, emphasis: 0, group: 0 },
	{ id: 4, text: "biggest", start: 3.59, end: 4.02, emphasis: 96, group: 1 },
	{ id: 5, text: "mistake", start: 4.04, end: 4.45, emphasis: 92, group: 1 },
	{ id: 6, text: "companies", start: 4.62, end: 5.01, emphasis: 10, group: 2 },
	{ id: 7, text: "make", start: 5.03, end: 5.26, emphasis: 8, group: 2 },
	{ id: 8, text: "is", start: 5.3, end: 5.43, emphasis: 0, group: 2 },
	{ id: 9, text: "trying", start: 5.47, end: 5.79, emphasis: 0, group: 2 },
	{ id: 10, text: "to", start: 5.81, end: 5.92, emphasis: 0, group: 2 },
	{ id: 11, text: "automate", start: 5.96, end: 6.47, emphasis: 98, group: 3 },
	{
		id: 12,
		text: "everything.",
		start: 6.5,
		end: 7.04,
		emphasis: 36,
		group: 3,
	},
];

const styleDescriptions: Record<CaptionStyle, string> = {
	Karaoke: "Active word highlight",
	Hormozi: "Aggressive phrase emphasis",
	"TikTok Basic": "Clean, high contrast captions",
	Minimal: "Quiet lower-third captions",
};

function classNames(...parts: Array<string | false | undefined>) {
	return parts.filter(Boolean).join(" ");
}

function formatTime(seconds: number) {
	const minutes = Math.floor(seconds / 60);
	const remainder = Math.floor(seconds % 60);
	const hundredths = Math.floor((seconds % 1) * 100);
	return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

export default function App() {
	const inputRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	// Bumped whenever another project takes over the editor, so work still in
	// flight for the previous one cannot write into it.
	const session = useRef(0);
	const saveQueue = useRef<Promise<void>>(Promise.resolve());
	const [words, setWords] = useState(seedWords);
	const [selectedId, setSelectedId] = useState(4);
	const [style, setStyle] = useState<CaptionStyle>("Hormozi");
	const [intensity, setIntensity] = useState(68);
	const [captionY, setCaptionY] = useState(61);
	const [playhead, setPlayhead] = useState(3.78);
	const [playing, setPlaying] = useState(false);
	const [safeArea, setSafeArea] = useState(true);
	const [sourceUrl, setSourceUrl] = useState<string | null>(null);
	const [duration, setDuration] = useState(0);
	const [sourceName, setSourceName] = useState("Example");
	const [language, setLanguage] = useState<Language>("English");
	const [showUpload, setShowUpload] = useState(false);
	const [processing, setProcessing] = useState(false);
	const [saved, setSaved] = useState(true);
	const [saveError, setSaveError] = useState(false);
	const [editRevision, setEditRevision] = useState(0);
	const [hook, setHook] = useState("");
	const [exporting, setExporting] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [projectId, setProjectId] = useState<string | null>(null);
	const [exportUrl, setExportUrl] = useState<string | null>(null);
	const [projects, setProjects] = useState<Project[]>([]);
	const [signedOut, setSignedOut] = useState(false);
	const demo = !sourceUrl && !projectId && words.length > 0;
	const timelineStart = demo ? 3.02 : 0;
	const timelineEnd = demo
		? 7.04
		: duration || words.reduce((end, word) => Math.max(end, word.end), 1);
	const timelineDuration = timelineEnd - timelineStart;

	const selected = words.find((word) => word.id === selectedId) ?? words.at(0);
	// Hold the current word through timing gaps until the next word starts.
	const active = words.findLast((word) => playhead >= word.start);
	const visible = useMemo(() => {
		const group = active?.group;
		return words.filter((word) => word.group === group);
	}, [active, words]);

	useEffect(() => {
		return () => {
			if (sourceUrl) URL.revokeObjectURL(sourceUrl);
		};
	}, [sourceUrl]);

	/** Empties the editor; the returned token identifies its next occupant. */
	function resetProject() {
		setProjectId(null);
		setExportUrl(null);
		setExporting(false);
		setProcessing(false);
		setWords([]);
		setHook("");
		setPlayhead(0);
		setDuration(0);
		setPlaying(false);
		setSourceUrl(null);
		setSaved(true);
		setSaveError(false);
		setEditRevision(0);
		setNotice(null);
		return ++session.current;
	}

	function applyDocument(document: Project["document"]) {
		setWords(
			document.words.map((word) => ({
				...word,
				id: Number(word.id),
				emphasis: word.emphasis * 100,
			})),
		);
		setStyle(document.style);
		setIntensity(document.intensity);
		setHook(document.hook);
		setCaptionY(document.captionY);
	}

	async function waitForProject(id: string, token: number) {
		for (let attempt = 0; attempt < 120; attempt++) {
			await new Promise((resolve) => window.setTimeout(resolve, 2_000));
			if (session.current !== token) return;
			const response = await fetch(`${apiUrl}/api/typography/projects/${id}`, {
				credentials: "include",
			});
			if (!response.ok) continue;
			const project = (await response.json()) as Project;
			if (session.current !== token) return;
			if (project.state === "failed") {
				setProjectId(null);
				setProcessing(false);
				setNotice("Transcription failed. Try a different video.");
				return;
			}
			if (project.state !== "ready") continue;
			applyDocument(project.document);
			setProcessing(false);
			setNotice(
				project.document.words.length
					? "Your word-level captions are ready."
					: "No speech was found in this video.",
			);
			return;
		}
		setProcessing(false);
		setNotice(
			"Transcription is taking longer than expected. Refresh this project shortly.",
		);
	}

	async function waitForExport(id: string, token: number) {
		for (;;) {
			await new Promise((resolve) => window.setTimeout(resolve, 3_000));
			if (session.current !== token) return;
			const response = await fetch(
				`${apiUrl}/api/typography/projects/${id}/export`,
				{
					credentials: "include",
				},
			);
			if (session.current !== token) return;
			if (response.status === 202) continue;
			const result = (await response.json()) as { url: string; error?: string };
			if (session.current !== token) return;
			if (!response.ok)
				throw new Error(result.error ?? "Export failed. Please try again.");
			setExportUrl(result.url);
			setNotice("Your H.264 MP4 is ready.");
			return;
		}
	}

	/** Runs an export to completion, reporting only while its project is open. */
	function trackExport(run: Promise<void>, token: number) {
		setExporting(true);
		void run
			.catch((error: unknown) => {
				if (session.current === token)
					setNotice(error instanceof Error ? error.message : "Export failed.");
			})
			.finally(() => {
				if (session.current === token) setExporting(false);
			});
	}

	async function showProject(project: Project, token: number) {
		setSourceName(project.title);
		setLanguage(project.language === "fi" ? "Finnish" : "English");
		applyDocument(project.document);
		if (project.state === "failed") {
			setNotice("Transcription failed. Upload the video again to retry.");
			return;
		}
		setProjectId(project.id);
		if (project.state === "processing") {
			setProcessing(true);
			void waitForProject(project.id, token);
		}
		const url = `${apiUrl}/api/typography/projects/${project.id}`;
		const video = await fetch(`${url}/video`, { credentials: "include" });
		if (video.ok) {
			const source = (await video.json()) as { url: string };
			if (session.current === token) setSourceUrl(source.url);
		}
		const exported = await fetch(`${url}/export`, { credentials: "include" });
		if (session.current !== token) return;
		if (exported.status === 202)
			trackExport(waitForExport(project.id, token), token);
		else if (exported.ok) {
			const result = (await exported.json()) as { url: string };
			if (session.current === token) setExportUrl(result.url);
		}
	}

	async function openProject(id: string) {
		const token = resetProject();
		try {
			// The list was read when the page loaded; edits may be newer.
			const response = await fetch(`${apiUrl}/api/typography/projects/${id}`, {
				credentials: "include",
			});
			if (!response.ok) throw new Error("Project unavailable");
			const project = (await response.json()) as Project;
			if (session.current === token) await showProject(project, token);
		} catch {
			if (session.current === token)
				setNotice("Could not open this project. Try again.");
		}
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: loads once on mount
	useEffect(() => {
		let token = ++session.current;
		void (async () => {
			const response = await fetch(`${apiUrl}/api/typography/projects`, {
				credentials: "include",
			});
			if (response.status === 401) {
				setSignedOut(true);
				return;
			}
			if (!response.ok) throw new Error("Projects unavailable");
			const all = (await response.json()) as Project[];
			// An unfinished upload has nothing to open.
			const openable = all.filter((project) => project.state !== "uploading");
			setProjects(openable);
			if (session.current !== token) return;
			const [latest] = openable;
			if (latest) {
				token = resetProject();
				await showProject(latest, token);
				if (session.current !== token) return;
			}
			if (all[0]?.state === "uploading") {
				setNotice(
					"Your previous upload did not finish. Choose the video again to retry.",
				);
				if (!latest) setShowUpload(true);
			}
		})().catch(() => {
			if (session.current === token)
				setNotice("Could not load your projects. Refresh to try again.");
		});
	}, []);

	useEffect(() => {
		if (!playing || !demo) return;
		const interval = window.setInterval(() => {
			setPlayhead((current) => (current >= 7.04 ? 3.02 : current + 0.04));
		}, 40);
		return () => window.clearInterval(interval);
	}, [demo, playing]);

	useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (
				event.target instanceof HTMLInputElement ||
				event.target instanceof HTMLButtonElement ||
				event.target instanceof HTMLTextAreaElement
			)
				return;
			if (event.code === "Space") {
				event.preventDefault();
				const video = videoRef.current;
				if (video) {
					if (video.paused) void video.play();
					else video.pause();
				}
				setPlaying((current) => !current);
			}
		}
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, []);

	useEffect(() => {
		if (!projectId || !editRevision) return;
		let stale = false;
		const timer = window.setTimeout(() => {
			saveQueue.current = saveQueue.current
				.then(async () => {
					const response = await fetch(
						`${apiUrl}/api/typography/projects/${projectId}`,
						{
							method: "PUT",
							credentials: "include",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({
								document: {
									version: 1,
									words: words.map((word) => ({
										...word,
										id: String(word.id),
										emphasis: word.emphasis / 100,
									})),
									style,
									intensity,
									hook,
									captionY,
								},
							}),
						},
					);
					if (!response.ok) throw new Error("Save failed");
				})
				.then(() => {
					if (!stale) {
						setSaved(true);
						setSaveError(false);
					}
				})
				.catch(() => {
					if (!stale) {
						setSaveError(true);
						setNotice("Could not save this edit. Check your connection.");
					}
				});
		}, 600);
		return () => {
			stale = true;
			window.clearTimeout(timer);
		};
	}, [captionY, editRevision, hook, intensity, projectId, style, words]);

	function changeSaved() {
		if (projectId && !processing) {
			setSaved(false);
			setSaveError(false);
			setEditRevision((current) => current + 1);
		}
	}

	function updateSelected(change: Partial<Word>) {
		setWords((current) =>
			current.map((word) =>
				word.id === selected?.id ? { ...word, ...change } : word,
			),
		);
		changeSaved();
	}

	function selectWord(word: Word) {
		setSelectedId(word.id);
		setPlayhead(word.start);
		if (videoRef.current) videoRef.current.currentTime = word.start;
	}

	function togglePlayback() {
		const video = videoRef.current;
		if (video) {
			if (video.paused) void video.play();
			else video.pause();
		}
		setPlaying((current) => !current);
	}

	async function selectFile(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		if (!file) return;
		if (!file.type.startsWith("video/")) {
			setNotice("Choose an MP4, MOV, or WebM video.");
			return;
		}
		if (file.size > 1024 * 1024 * 1024) {
			setNotice("Videos must be 1 GB or smaller.");
			return;
		}
		const token = resetProject();
		setSourceUrl(URL.createObjectURL(file));
		setSourceName(file.name);
		setProcessing(true);
		setShowUpload(false);
		try {
			const projectResponse = await fetch(`${apiUrl}/api/typography/projects`, {
				method: "POST",
				credentials: "include",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					filename: file.name,
					language: language === "English" ? "en" : "fi",
					contentType: file.type,
					byteSize: file.size,
				}),
			});
			if (projectResponse.status === 401) {
				setSignedOut(true);
				throw new Error("Sign into VISP, then upload your video.");
			}
			if (!projectResponse.ok)
				throw new Error(
					await refusalMessage(
						projectResponse,
						"Could not create the project.",
					),
				);
			const created = (await projectResponse.json()) as {
				project: Project;
				uploadUrl: string;
			};
			const upload = await fetch(created.uploadUrl, {
				method: "PUT",
				headers: { "content-type": file.type },
				body: file,
			});
			if (!upload.ok) throw new Error("Could not upload the video.");
			const finalized = await fetch(
				`${apiUrl}/api/typography/projects/${created.project.id}/finalize`,
				{ method: "POST", credentials: "include" },
			);
			if (!finalized.ok)
				throw new Error(
					await refusalMessage(finalized, "Could not start transcription."),
				);
			setProjects((current) => [
				{ ...created.project, state: "processing" },
				...current,
			]);
			if (session.current !== token) return;
			setProjectId(created.project.id);
			setNotice("Video uploaded. VISP is creating word-level captions.");
			void waitForProject(created.project.id, token);
		} catch (error) {
			if (session.current !== token) return;
			setNotice(
				error instanceof Error ? error.message : "Video upload failed.",
			);
			setProcessing(false);
		}
	}

	function exportProject() {
		if (!projectId) {
			setNotice("Upload and transcribe a video before exporting.");
			return;
		}
		const token = session.current;
		const id = projectId;
		setExportUrl(null);
		const run = async () => {
			const response = await fetch(
				`${apiUrl}/api/typography/projects/${id}/export`,
				{ method: "POST", credentials: "include" },
			);
			if (!response.ok)
				throw new Error(
					await refusalMessage(response, "Export could not start."),
				);
			if (session.current !== token) return;
			setNotice(
				"Export started. Your MP4 will appear when rendering finishes.",
			);
			await waitForExport(id, token);
		};
		trackExport(run(), token);
	}

	const previewClass = `phone-preview style-${style.toLowerCase().replaceAll(" ", "-")}`;

	return (
		<main className="app-shell">
			<header className="topbar">
				<a className="brand" href="/" aria-label="VISP Typography home">
					<MeterMark />
					<span className="brand-name">VISP</span>
					<span className="brand-sub">Typography</span>
				</a>
				<div className="project-title">
					<span className="project-name">
						{sourceName.replace(/\.[^/.]+$/, "")}
					</span>
					<span
						className={classNames(
							"save-state",
							!saved && "saving",
							saveError && "failed",
						)}
						role="status"
					>
						<span className="status-dot" />
						{projectId
							? saved
								? "Saved"
								: saveError
									? "Save failed"
									: "Saving"
							: "Preview"}
					</span>
					{saveError && (
						<button
							className="quiet-button"
							type="button"
							onClick={changeSaved}
						>
							Retry save
						</button>
					)}
				</div>
				<div className="topbar-actions">
					{projects.length > 0 && (
						<select
							className="quiet-button project-picker"
							aria-label="Open project"
							value=""
							disabled={!saved || (processing && !projectId)}
							onChange={(event) => void openProject(event.target.value)}
						>
							<option value="" disabled>
								Open project
							</option>
							{projects.map((project) => (
								<option key={project.id} value={project.id}>
									{project.title}
								</option>
							))}
						</select>
					)}
					{signedOut ? (
						<a className="quiet-button sign-in" href={signInUrl}>
							Sign in
						</a>
					) : (
						<button
							className="quiet-button"
							type="button"
							onClick={() => setShowUpload(true)}
						>
							New project
						</button>
					)}
					{exportUrl && (
						<a className="export-button" href={exportUrl}>
							Download MP4
						</a>
					)}
					<button
						className="export-button"
						type="button"
						onClick={exportProject}
						disabled={exporting || !saved}
					>
						{exporting
							? "Preparing export..."
							: exportUrl
								? "Export again"
								: "Export"}
					</button>
				</div>
			</header>

			<ChainStrip
				source={sourceUrl ? "on" : "off"}
				transcribe={processing ? "live" : projectId ? "on" : "off"}
				style={projectId && !processing ? "on" : "off"}
				export={exportUrl ? "on" : exporting ? "live" : "off"}
			/>

			<section className="workspace">
				<aside className="transcript-panel panel">
					<div className="panel-header">
						<div>
							<p className="eyebrow">Transcript</p>
							<h1>Words</h1>
						</div>
					</div>
					<div className="language-row">
						<span className="language-badge">
							{language === "English" ? "EN" : "FI"}
						</span>
						<span>{language} transcription</span>
					</div>
					<div className="transcript-copy">
						{words.map((word) => (
							<button
								className={classNames(
									"word-chip",
									word.id === selected?.id && "selected",
									word.emphasis > 75 && "important",
								)}
								type="button"
								key={word.id}
								onClick={() => selectWord(word)}
							>
								{word.text}
							</button>
						))}
					</div>
					<div className="panel-footer">
						Click a word to edit its timing, style, and emphasis.
					</div>
				</aside>

				<section className="editor-stage">
					<div className="stage-toolbar">
						<span className="tool-button active">9:16</span>
						<button
							className="tool-button"
							type="button"
							onClick={() => setSafeArea((value) => !value)}
						>
							{safeArea ? "Safe areas on" : "Safe areas off"}
						</button>
						<span className="duration">
							{formatTime(timelineEnd).slice(0, -3)}
						</span>
					</div>
					<div className="preview-wrap">
						<div className={previewClass}>
							{sourceUrl ? (
								// Captions are the editor overlay, not a sidecar VTT track.
								// biome-ignore lint/a11y/useMediaCaption: source being captioned
								<video
									ref={videoRef}
									className="source-video"
									src={sourceUrl}
									playsInline
									onLoadedMetadata={(event) =>
										setPlayhead(event.currentTarget.currentTime)
									}
									onDurationChange={(event) => {
										const value = event.currentTarget.duration;
										setDuration(
											Number.isFinite(value) && value > 0 ? value : 0,
										);
									}}
									onPlay={() => setPlaying(true)}
									onPause={() => setPlaying(false)}
									onTimeUpdate={(event) =>
										setPlayhead(event.currentTarget.currentTime)
									}
								/>
							) : (
								demo && <PreviewBackdrop />
							)}
							<div className="preview-vignette" />
							{safeArea && <SafeArea />}
							{hook && <div className="hook-overlay">{hook}</div>}
							<div
								className="caption-preview"
								style={
									style === "Minimal" ? undefined : { top: `${captionY}%` }
								}
							>
								{visible.map((word) => (
									<span
										key={word.id}
										className={classNames(
											word.id === active?.id && "active",
											word.emphasis >= intensity && "emphasized",
										)}
									>
										{word.text}
									</span>
								))}
							</div>
							{processing && <ProcessingOverlay />}
							{!projectId && !sourceUrl && signedOut && (
								<a className="preview-start" href={signInUrl}>
									<span>Sign in to caption a video</span>
								</a>
							)}
							{!projectId && !sourceUrl && !signedOut && (
								<button
									className="preview-start"
									type="button"
									onClick={() => setShowUpload(true)}
								>
									<span>Upload a video to start</span>
								</button>
							)}
						</div>
					</div>
					<div className="playback-row">
						<button
							className="play-button"
							type="button"
							onClick={togglePlayback}
							aria-label={playing ? "Pause" : "Play"}
						>
							{playing ? "Ⅱ" : "▶"}
						</button>
						<span className="timecode">{formatTime(playhead)}</span>
						<input
							aria-label="Playhead"
							type="range"
							min={timelineStart}
							max={timelineEnd}
							step="0.01"
							value={playhead}
							onChange={(event) => {
								const value = Number(event.target.value);
								setPlayhead(value);
								if (videoRef.current) videoRef.current.currentTime = value;
							}}
						/>
						<span className="timecode">{formatTime(timelineEnd)}</span>
					</div>
					<section className="timeline panel">
						<div className="timeline-header">
							<span>Caption timeline</span>
							{selected && (
								<span>
									{formatTime(selected.start)} — {formatTime(selected.end)}
								</span>
							)}
						</div>
						<div className="timeline-track">
							<div
								className="playhead"
								style={{
									left: `${String(((playhead - timelineStart) / timelineDuration) * 100)}%`,
								}}
							/>
							{words.map((word) => {
								const left =
									((word.start - timelineStart) / timelineDuration) * 100;
								const width =
									((word.end - word.start) / timelineDuration) * 100;
								return (
									<button
										className={classNames(
											"timeline-word",
											word.id === selected?.id && "selected",
											word.emphasis > 75 && "important",
										)}
										type="button"
										key={word.id}
										style={{
											left: `${String(left)}%`,
											width: `${String(width)}%`,
										}}
										onClick={() => selectWord(word)}
									>
										{word.text}
									</button>
								);
							})}
						</div>
					</section>
				</section>

				<aside className="inspector panel">
					<div className="inspector-tabs">
						<span className="tab active">Word</span>
					</div>
					<div className="inspector-body">
						<p className="eyebrow">Selected word</p>
						{selected ? (
							<>
								<input
									className="word-input"
									aria-label="Selected word"
									value={selected.text}
									onChange={(event) =>
										updateSelected({ text: event.target.value })
									}
								/>
								<label className="switch-row">
									<span>
										<strong>Supersize</strong>
										<small>Make this word larger</small>
									</span>
									<input
										type="checkbox"
										checked={selected.emphasis > 75}
										onChange={(event) =>
											updateSelected({
												emphasis: event.target.checked ? 96 : 18,
											})
										}
									/>
									<span className="switch" />
								</label>
								<div className="two-fields">
									<label className="field-label">
										Start
										<input
											type="number"
											step="0.01"
											value={selected.start}
											onChange={(event) =>
												updateSelected({ start: Number(event.target.value) })
											}
										/>
									</label>
									<label className="field-label">
										End
										<input
											type="number"
											step="0.01"
											value={selected.end}
											onChange={(event) =>
												updateSelected({ end: Number(event.target.value) })
											}
										/>
									</label>
								</div>
							</>
						) : (
							<p className="hint">This project has no words yet.</p>
						)}
						<div className="divider" />
						<label className="field-label">
							AI intensity <span className="value">{intensity}%</span>
							<input
								type="range"
								min="0"
								max="100"
								value={intensity}
								onChange={(event) => {
									setIntensity(Number(event.target.value));
									changeSaved();
								}}
							/>
						</label>
						<p className="hint">
							Controls how often the AI uses bold words, scale, and motion. Your
							edits stay in place.
						</p>
						<div className="divider" />
						<label className="field-label">
							Caption position <span className="value">{captionY}%</span>
							<input
								type="range"
								min="25"
								max="80"
								value={captionY}
								onChange={(event) => {
									setCaptionY(Number(event.target.value));
									changeSaved();
								}}
							/>
						</label>
						<label className="field-label">
							Hook or CTA
							<textarea
								value={hook}
								maxLength={80}
								onChange={(event) => {
									setHook(event.target.value);
									changeSaved();
								}}
								placeholder="WAIT FOR #3"
							/>
						</label>
					</div>
				</aside>
			</section>

			<section className="style-dock">
				<div className="style-dock-label">
					<span className="eyebrow">Caption style</span>
					<strong>{style}</strong>
				</div>
				<div className="style-list">
					{(Object.keys(styleDescriptions) as CaptionStyle[]).map((item) => (
						<button
							className={classNames("style-card", style === item && "selected")}
							type="button"
							key={item}
							onClick={() => {
								setStyle(item);
								changeSaved();
							}}
						>
							<span
								className={`style-sample sample-${item.toLowerCase().replaceAll(" ", "-")}`}
							>
								Aa
							</span>
							<span>
								<strong>{item}</strong>
								<small>{styleDescriptions[item]}</small>
							</span>
						</button>
					))}
				</div>
			</section>

			{showUpload && (
				<div className="modal-backdrop">
					<button
						type="button"
						className="modal-dismiss"
						aria-label="Close upload"
						onClick={() => setShowUpload(false)}
					/>
					<section
						className="upload-modal"
						role="dialog"
						aria-modal="true"
						aria-labelledby="upload-heading"
					>
						<button
							className="close-button"
							type="button"
							onClick={() => setShowUpload(false)}
							aria-label="Close upload"
						>
							×
						</button>
						<p className="eyebrow">New project</p>
						<h2 id="upload-heading">Turn speech into typography.</h2>
						<p className="modal-copy">
							Upload a video up to 1 GB. Your project and media stay available
							for 14 days.
						</p>
						<button
							className="dropzone"
							type="button"
							onClick={() => inputRef.current?.click()}
						>
							<span className="upload-icon">↑</span>
							<strong>Choose a video</strong>
							<span>MP4, MOV, or WebM</span>
						</button>
						<label className="field-label">
							Spoken language
							<select
								value={language}
								onChange={(event) =>
									setLanguage(event.target.value as Language)
								}
							>
								<option>English</option>
								<option>Finnish</option>
							</select>
						</label>
						<input
							ref={inputRef}
							className="visually-hidden"
							type="file"
							accept="video/mp4,video/quicktime,video/webm,video/*"
							onChange={selectFile}
						/>
					</section>
				</div>
			)}
			{notice && (
				<button
					className="notice"
					type="button"
					onClick={() => setNotice(null)}
				>
					{notice}
					<span>×</span>
				</button>
			)}
		</main>
	);
}

// Monochrome level-meter mark — the VISP brand mark.
function MeterMark() {
	return (
		<span className="meter-mark" aria-hidden="true">
			{[6, 12, 9, 16, 11, 7].map((height, index) => (
				<i key={String(index)} style={{ height }} />
			))}
		</span>
	);
}

type NodeState = "off" | "on" | "live";

// The signal chain: pipeline stages carrying their own state.
function ChainStrip(
	props: Record<"source" | "transcribe" | "style" | "export", NodeState>,
) {
	const nodes: Array<[string, NodeState]> = [
		["Source", props.source],
		["Transcribe", props.transcribe],
		["Style", props.style],
		["Export", props.export],
	];
	return (
		<div className="chain-strip">
			{nodes.map(([label, state], index) => (
				<Fragment key={label}>
					{index > 0 && <span className="chain-link" />}
					<span className={classNames("chain-node", state !== "off" && state)}>
						{label}
					</span>
				</Fragment>
			))}
		</div>
	);
}

function PreviewBackdrop() {
	return (
		<div className="demo-video" role="img" aria-label="Video preview">
			<div className="window-light one" />
			<div className="window-light two" />
			<div className="person">
				<div className="hair" />
				<div className="face" />
				<div className="shirt" />
			</div>
			<div className="desk" />
			<div className="plant">
				<i />
				<i />
				<i />
			</div>
		</div>
	);
}

function SafeArea() {
	return (
		<>
			<div className="safe-top">
				<span>Safe area</span>
			</div>
			<div className="safe-bottom">
				<span>TikTok controls</span>
			</div>
		</>
	);
}

function ProcessingOverlay() {
	return (
		<div className="processing">
			<span className="spinner" />
			Creating word-level captions…
		</div>
	);
}
