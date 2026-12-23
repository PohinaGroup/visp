import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

// Run with the typography dev server: node apps/typography/check-projects.mjs
const appUrl = process.env.TYPOGRAPHY_URL ?? "http://127.0.0.1:5175";
const words = ["old", "project", "words"].map((text, index) => ({
	id: String(index + 1),
	text,
	start: index,
	end: index + 0.9,
	emphasis: 0,
	group: 0,
}));
const project = (id, change = {}) => ({
	id,
	title: id,
	language: "en",
	state: "ready",
	document: {
		version: 1,
		style: "Hormozi",
		intensity: 50,
		hook: "",
		captionY: 62,
		words,
	},
	...change,
});
const document = (newWords) => ({ ...project("x").document, words: newWords });
const ok = { json: { ok: true } };
const accepted = {
	"POST /projects": {
		json: {
			project: project("new-video", { state: "uploading" }),
			uploadUrl: "https://media.invalid/upload",
		},
	},
	"POST /projects/new-video/finalize": ok,
};
const exported = {
	"GET /projects/old-video/export": {
		json: { url: "https://media.invalid/OLD.mp4" },
	},
	"PUT /projects/old-video": ok,
	"POST /projects/old-video/export": ok,
};

const browser = await chromium.launch();

async function open(
	projects,
	replies = {},
	viewport = { width: 1280, height: 720 },
) {
	const page = await browser.newPage({ viewport });
	page.setDefaultTimeout(8_000);
	const calls = [];
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route("https://media.invalid/**", (route) =>
		route.request().method() === "GET"
			? route.abort()
			: route.fulfill({ headers: { "access-control-allow-origin": "*" } }),
	);
	await page.route("**/api/typography/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		const call = `${route.request().method()} ${path.replace("/api/typography", "")}`;
		calls.push(call);
		const found = projects.find((item) => call === `GET /projects/${item.id}`);
		return route.fulfill(
			replies[call] ??
				(call === "GET /projects" ? { json: projects } : undefined) ??
				(found ? { json: found } : undefined) ?? {
					status: 404,
					json: { error: "Not found" },
				},
		);
	});
	await page.goto(appUrl);
	await page.waitForLoadState("networkidle");
	return { page, calls, errors };
}

async function upload(page) {
	await page.getByRole("button", { name: "New project" }).click();
	await page.locator("input[type=file]").setInputFiles({
		name: "new-video.mp4",
		mimeType: "video/mp4",
		buffer: Buffer.from("video"),
	});
}
const chips = (page) => page.locator(".word-chip").allTextContents();
const title = (page) => page.locator(".project-name").textContent();
const notice = (page, text) =>
	page.locator(".notice", { hasText: text }).waitFor();

const hook = (page) => page.getByRole("textbox", { name: "Hook or CTA" });
const fastPolling = (page) =>
	page.addInitScript(() => {
		const timeout = window.setTimeout;
		window.setTimeout = (callback, delay, ...args) =>
			timeout(callback, delay >= 2_000 ? 5 : delay, ...args);
	});

const checks = {
	"captions cannot be edited before they arrive, however long that takes":
		async () => {
			const { page, calls } = await open([], {
				...accepted,
				"GET /projects/new-video": {
					json: project("new-video", {
						state: "processing",
						document: document([]),
					}),
				},
			});
			await fastPolling(page);
			await page.reload();
			await upload(page);
			await notice(page, "transcribing");
			const polls = calls.length;
			await page.waitForTimeout(500);
			assert.ok(calls.length > polls, "stopped waiting for the captions");
			await hook(page)
				.fill("HI", { timeout: 500 })
				.catch(() => {});
			await page.waitForTimeout(800);
			assert.deepEqual(
				calls.filter((call) => call.startsWith("PUT")),
				[],
			);
		},
	"a network blip does not strand the transcription": async () => {
		const { page } = await open([], accepted);
		let polls = 0;
		await page.route("**/projects/new-video", (route) =>
			++polls === 1
				? route.abort()
				: route.fulfill({ json: project("new-video") }),
		);
		await upload(page);
		await notice(page, "captions are ready");
	},
	"a network blip does not strand the export": async () => {
		const { page } = await open([project("old-video")]);
		let polls = 0;
		await page.route("**/projects/old-video/export", (route) => {
			if (route.request().method() === "POST") return route.fulfill(ok);
			return ++polls === 1
				? route.abort()
				: route.fulfill(exported["GET /projects/old-video/export"]);
		});
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("link", { name: "Download MP4" }).waitFor();
	},
	"an edit retires the finished export": async () => {
		const { page } = await open([project("old-video")], exported);
		const link = page.getByRole("link", { name: "Download MP4" });
		await link.waitFor();
		await hook(page).fill("HI");
		await page.getByText("Saved", { exact: true }).waitFor();
		assert.equal(await link.count(), 0);
	},
	"an export that is out of date stays quiet on load": async () => {
		const { page } = await open([project("old-video")], {
			"GET /projects/old-video/export": {
				status: 409,
				json: { error: "The project changed after this export." },
			},
		});
		await page.waitForTimeout(300);
		assert.equal(await page.locator(".notice").count(), 0);
		assert.ok(
			await page
				.getByRole("button", { name: "Export", exact: true })
				.isEnabled(),
		);
	},
	"an upload shows its progress and guards the tab": async () => {
		const { page } = await open([], accepted);
		let release;
		const held = new Promise((resolve) => {
			release = resolve;
		});
		await page.route("https://media.invalid/upload", async (route) => {
			await held;
			await route.abort();
		});
		await upload(page);
		await page.getByText(/Uploading video \d+%/).waitFor();
		assert.ok(
			await page.evaluate(
				() =>
					!window.dispatchEvent(
						new Event("beforeunload", { cancelable: true }),
					),
			),
		);
		release();
		await notice(page, "upload was interrupted");
	},
	"a failed transcription retries without a new upload": async () => {
		const { page, calls } = await open(
			[project("broken", { state: "failed", document: document([]) })],
			{ "POST /projects/broken/finalize": ok },
		);
		await page.route("**/projects/broken", (route) =>
			route.fulfill({ json: project("broken") }),
		);
		await page.getByRole("button", { name: "Try again" }).click();
		await notice(page, "captions are ready");
		assert.ok(!calls.includes("POST /projects"));
		assert.equal((await chips(page)).length, 3);
	},
	"refusals say what is actually wrong": async () => {
		const { page } = await open([project("old-video")], {
			"POST /projects/old-video/export": {
				status: 403,
				json: { error: "Monthly quota used, resets 1 January" },
			},
		});
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await notice(page, "Monthly quota used, resets 1 January.");
	},
	"an emptied word is neither saved nor an error": async () => {
		const { page, calls } = await open([project("old-video")], exported);
		const word = page.locator(".word-input");
		await word.fill("");
		await page.waitForTimeout(800);
		assert.equal(await page.locator(".notice").count(), 0);
		assert.ok(!calls.some((call) => call.startsWith("PUT")));
		await word.fill("new");
		await page.getByText("Saved", { exact: true }).waitFor();
		assert.deepEqual(await chips(page), ["new", "project", "words"]);
	},
	"captions can be split, joined, and trimmed": async () => {
		const { page } = await open([project("old-video")], exported);
		const caption = async () =>
			(await page.locator(".caption-preview span").allTextContents()).join(" ");
		await page.locator(".word-chip", { hasText: "project" }).click();
		await page.getByRole("button", { name: "Start new caption here" }).click();
		assert.equal(await caption(), "project words");
		await page.getByRole("button", { name: "Join previous caption" }).click();
		assert.equal(await caption(), "old project words");
		await page.getByRole("button", { name: "Delete word" }).click();
		assert.deepEqual(await chips(page), ["old", "words"]);
	},
	"more intensity means more emphasis": async () => {
		const emphases = [0, 0.3, 0.9];
		const { page } = await open(
			[
				project("old-video", {
					document: document(
						words.map((word, index) => ({
							...word,
							emphasis: emphases[index],
						})),
					),
				}),
			],
			exported,
		);
		const counts = [];
		for (const value of ["0", "50", "100"]) {
			await page.getByRole("slider", { name: /AI intensity/ }).fill(value);
			counts.push(await page.locator(".word-chip.important").count());
		}
		assert.deepEqual(counts, [0, 1, 2]);
	},
	"a dropped video uploads and an unsupported one says why": async () => {
		const { page } = await open([], {
			...accepted,
			"GET /projects/new-video": { json: project("new-video") },
		});
		const drop = (name, type) =>
			page.evaluate(
				([fileName, fileType]) => {
					const dataTransfer = new DataTransfer();
					dataTransfer.items.add(
						new File(["video"], fileName, { type: fileType }),
					);
					document.body.dispatchEvent(
						new DragEvent("drop", {
							bubbles: true,
							cancelable: true,
							dataTransfer,
						}),
					);
				},
				[name, type],
			);
		await drop("clip.avi", "video/x-msvideo");
		await notice(page, "Choose an MP4, MOV, or WebM");
		await drop("clip.m4v", "video/x-m4v");
		await notice(page, "captions are ready");
	},
	"timeline words stay readable in a one-minute video": async () => {
		const { page } = await open([
			project("old-video", {
				document: document(
					Array.from({ length: 160 }, (_, index) => ({
						...words[0],
						id: String(index + 1),
						text: "word",
						start: index * 0.375,
						end: index * 0.375 + 0.35,
					})),
				),
			}),
		]);
		const [first, second] = await page
			.locator(".timeline-word")
			.evaluateAll((items) =>
				items.slice(0, 2).map((item) => {
					const { left, right, width } = item.getBoundingClientRect();
					return { left, right, width };
				}),
			);
		assert.ok(first.width >= 36, `words are ${first.width}px wide`);
		assert.ok(first.right <= second.left, "words overlap");
		await page
			.getByRole("slider", { name: "Playhead", exact: true })
			.fill("50");
		await page.waitForTimeout(100);
		const visible = await page.evaluate(() => {
			const { left } = document
				.querySelector(".playhead")
				.getBoundingClientRect();
			const track = document.querySelector(".timeline").getBoundingClientRect();
			return left >= track.left && left <= track.right;
		});
		assert.ok(visible, "the playhead left the timeline");
	},
	"the editor fits a phone": async () => {
		const { page } = await open([project("old-video")], exported, {
			width: 375,
			height: 812,
		});
		await page.getByRole("link", { name: "Download MP4" }).waitFor();
		assert.ok(
			(await page.evaluate(() => document.documentElement.scrollWidth)) <= 375,
		);
		const preview = await page.locator(".phone-preview").boundingBox();
		assert.ok(preview.y + preview.height <= 812, "preview is off screen");
		for (const name of ["Export again", "Delete word", "New project"])
			assert.ok(
				await page.getByRole("button", { name }).evaluate((button) => {
					button.scrollIntoView();
					const { left, right } = button.getBoundingClientRect();
					return left >= 0 && right <= 375;
				}),
				name,
			);
	},
	"a failed upload never touches the previous project": async () => {
		const { page, calls } = await open([project("old-video")], {
			...exported,
			"POST /projects": { status: 400, json: { error: "no" } },
		});
		await page.getByRole("link", { name: "Download MP4" }).waitFor();
		await upload(page);
		await notice(page, "Could not create the project");
		assert.equal(await page.getByRole("link", { name: /Download/ }).count(), 0);
		assert.deepEqual(await chips(page), []);
		const before = calls.length;
		await page.getByRole("textbox", { name: "Hook or CTA" }).fill("HI");
		await page.waitForTimeout(800);
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await notice(page, "Upload and transcribe a video");
		assert.deepEqual(calls.slice(before), []);
	},
	"a new upload replaces the previous project": async () => {
		const { page } = await open([project("old-video")], {
			...exported,
			...accepted,
			"GET /projects/new-video": {
				json: project("new-video", {
					document: document([{ ...words[0], text: "fresh" }]),
				}),
			},
		});
		await upload(page);
		await notice(page, "captions are ready");
		assert.deepEqual(await chips(page), ["fresh"]);
		assert.equal(await page.getByRole("link", { name: /Download/ }).count(), 0);
	},
	"an export of the previous project stays with it": async () => {
		const { page } = await open([project("old-video")], {
			...accepted,
			"GET /projects/old-video/export": { status: 202, json: { url: null } },
			"GET /projects/new-video": { json: project("new-video") },
		});
		await page.getByRole("button", { name: "Preparing export..." }).waitFor();
		await page.route("**/projects/old-video/export", (route) =>
			route.fulfill(exported["GET /projects/old-video/export"]),
		);
		await upload(page);
		await notice(page, "captions are ready");
		await page.waitForTimeout(3_200);
		assert.equal(await page.getByRole("link", { name: /Download/ }).count(), 0);
		assert.ok(
			await page
				.getByRole("button", { name: "Export", exact: true })
				.isEnabled(),
		);
	},
	"a video without speech keeps the editor open": async () => {
		const { page, errors } = await open([], {
			...accepted,
			"GET /projects/new-video": {
				json: project("new-video", { document: document([]) }),
			},
		});
		await upload(page);
		await notice(page, "No speech");
		assert.deepEqual(errors, []);
		assert.ok(await page.locator(".workspace").isVisible());
	},
	"a signed-out visitor gets a sign-in link": async () => {
		const { page } = await open([], {
			"GET /projects": { status: 401, json: { error: "no" } },
		});
		const link = page.getByRole("link", { name: /Sign in/ }).first();
		assert.match(
			await link.getAttribute("href"),
			/\/login\?redirect=\/api\/typography\/open$/,
		);
		assert.equal(await title(page), "Example");
	},
	"a failed transcription says so after a reload": async () => {
		const { page } = await open([
			project("broken", { state: "failed", document: document([]) }),
		]);
		await notice(page, "Transcription failed");
		assert.deepEqual(await chips(page), []);
		assert.equal(await title(page), "broken");
	},
	"an unfinished upload does not hide finished projects": async () => {
		const { page } = await open([
			project("unfinished", { state: "uploading" }),
			project("old-video"),
			project("older", {
				document: document([{ ...words[0], text: "older" }]),
			}),
		]);
		await notice(page, "did not finish");
		assert.equal(await title(page), "old-video");
		const picker = page.getByRole("combobox", { name: "Open project" });
		assert.ok(!(await picker.textContent()).includes("unfinished"));
		await picker.selectOption({ label: "older" });
		await page.locator(".word-chip", { hasText: "older" }).waitFor();
		assert.deepEqual(await chips(page), ["older"]);
	},
	"a server error is not shown as an empty account": async () => {
		const { page } = await open([], { "GET /projects": { status: 500 } });
		await notice(page, "Could not load your projects");
	},
};
for (const [width, height] of [
	[1024, 768],
	[1280, 720],
	[1366, 768],
	[1440, 791],
	[1440, 900],
	[1920, 1080],
])
	checks[`the preview leaves the scrubber free at ${width}x${height}`] =
		async () => {
			const { page } = await open(
				[project("old-video")],
				{},
				{ width, height },
			);
			const [preview, row] = await Promise.all(
				[".phone-preview", ".playback-row"].map((selector) =>
					page.locator(selector).boundingBox(),
				),
			);
			assert.ok(
				preview.y + preview.height <= row.y,
				`preview ends at ${preview.y + preview.height}, controls start at ${row.y}`,
			);
			assert.ok(Math.abs(preview.width / preview.height - 9 / 16) < 0.01);
		};

const results = await Promise.all(
	Object.entries(checks).map(async ([name, check]) => {
		try {
			await check();
			console.log(`PASS: ${name}`);
			return true;
		} catch (error) {
			console.log(`FAIL: ${name}\n  ${error.message.split("\n")[0]}`);
			return false;
		}
	}),
);
await browser.close();
if (results.includes(false)) process.exitCode = 1;
