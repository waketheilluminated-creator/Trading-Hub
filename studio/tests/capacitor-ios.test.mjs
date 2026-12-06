import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { alertsRequestGuard } from "../lib/alerts/engine.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

function pngInfo(buf) {
  assert.equal(buf[0], 0x89);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

test("capacitor shell loads only the deployed mobile host and keeps alerts localhost-only", () => {
  const config = read("../capacitor.config.ts");
  const pkg = JSON.parse(read("../package.json"));
  assert.match(config, /appId:\s*"com\.wake\.tradinghub"/);
  assert.match(config, /appName:\s*"Trading Hub"/);
  assert.match(config, /webDir:\s*"native-shell"/);
  assert.match(config, /url:\s*"https:\/\/trading-hub-iota\.vercel\.app\/mobile"/);
  assert.match(config, /cleartext:\s*false/);
  assert.match(config, /allowNavigation:\s*\[\s*"trading-hub-iota\.vercel\.app"\s*\]/);
  assert.match(config, /errorPath:\s*"offline.html"/);
  assert.match(config, /overlaysWebView:\s*false/);
  assert.match(config, /style:\s*"DARK"/);
  assert.doesNotMatch(config, /api[_-]?key|secret|BEGIN PRIVATE|sk-[A-Za-z0-9]/i);
  assert.equal(pkg.scripts["ios:sync"], "cap sync ios");
  assert.equal(pkg.scripts["ios:open"], "cap open ios");

  const offline = read("../native-shell/offline.html");
  assert.match(offline, /You're offline/);
  assert.match(offline, /当前网络不可用/);
  assert.match(offline, /#131722/);

  const request = new Request("https://trading-hub-iota.vercel.app/api/alerts", {
    method: "POST",
    headers: {
      origin: "https://trading-hub-iota.vercel.app",
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: "{}",
  });
  const guard = alertsRequestGuard(request, true);
  assert.equal(guard.ok, false);
  assert.equal(guard.status, 403);
});

test("iOS project is iPhone portrait and landscape, iOS 16, unsigned, with every icon slot", () => {
  const plist = read("../ios/App/App/Info.plist");
  const project = read("../ios/App/App.xcodeproj/project.pbxproj");
  const launch = read("../ios/App/App/Base.lproj/LaunchScreen.storyboard");
  const icons = JSON.parse(read("../ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json"));
  const iphone = plist.match(/<key>UISupportedInterfaceOrientations<\/key>\s*<array>([\s\S]*?)<\/array>/);
  assert.ok(iphone);
  assert.match(iphone[1], /UIInterfaceOrientationPortrait</);
  assert.match(iphone[1], /UIInterfaceOrientationLandscapeLeft/);
  assert.match(iphone[1], /UIInterfaceOrientationLandscapeRight/);
  assert.doesNotMatch(iphone[1], /UpsideDown/);
  assert.match(plist, /UIStatusBarStyleLightContent/);
  assert.match(plist, /UIViewControllerBasedStatusBarAppearance/);
  assert.match(plist, /NSUserNotificationsUsageDescription/);
  assert.match(plist, /trendline/);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = com\.wake\.tradinghub;/);
  assert.match(project, /IPHONEOS_DEPLOYMENT_TARGET = 16\.0;/);
  assert.match(project, /TARGETED_DEVICE_FAMILY = 1;/);
  assert.doesNotMatch(project, /DEVELOPMENT_TEAM =/);
  assert.match(launch, /0\.07450980392156863/);
  assert.match(launch, /appearance="dark"/);
  assert.doesNotMatch(launch, /Splash/);

  const expected = [
    ["Icon-20@2x.png", 40],
    ["Icon-20@3x.png", 60],
    ["Icon-29@2x.png", 58],
    ["Icon-29@3x.png", 87],
    ["Icon-40@2x.png", 80],
    ["Icon-40@3x.png", 120],
    ["Icon-60@2x.png", 120],
    ["Icon-60@3x.png", 180],
    ["Icon-1024.png", 1024],
  ];
  assert.equal(icons.images.length, expected.length);
  for (const [filename, size] of expected) {
    assert.ok(icons.images.some((image) => image.filename === filename));
    const info = pngInfo(readFileSync(new URL(`../ios/App/App/Assets.xcassets/AppIcon.appiconset/${filename}`, import.meta.url)));
    assert.equal(info.width, size, filename);
    assert.equal(info.height, size, filename);
    assert.equal(info.colorType, 2, filename);
  }
});
