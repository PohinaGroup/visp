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

const checks = {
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
