import {test,expect,devices} from "@playwright/test";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const verification=JSON.parse(fs.readFileSync(path.join(ROOT,"data/verification.json"),"utf8"));
const SITE="/";

async function isolateExternalRequests(page,buildId="25247047"){
  await page.route("https://api.steamcmd.net/**",route=>route.fulfill({
    status:200,
    contentType:"application/json",
    body:JSON.stringify({status:"success",data:{"2394010":{depots:{branches:{public:{buildid:buildId}}}},"1623730":{depots:{branches:{public:{buildid:"25246127"}}}}}})
  }));
}

async function expectReady(page){
  await expect(page.locator("body")).toHaveAttribute("data-data-state","ready");
  await expect(page.locator("#palCount")).toHaveText("288形態");
  await expect(page.locator("#comboCount")).toHaveText("41,328組");
}

async function openReady(page){
  await page.goto(SITE);
  await expectReady(page);
}

async function selectPal(page,slot,id){
  await page.locator(slot).click();
  await expect(page.locator("#pickerModal")).toHaveClass(/open/);
  await page.locator("#pickerSearch").fill(id);
  await page.locator(`#pickerList [data-id="${id}"]`).click();
  await expect(page.locator("#pickerModal")).not.toHaveClass(/open/);
}

async function expectLoadedPalIcon(locator,{informative=false}={}){
  await expect(locator).toHaveCount(1);
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toHaveAttribute("src",/^assets\/pal-icons\/[a-z0-9_]+\.png$/);
  await expect(locator).toHaveAttribute("alt",informative?/.+のアイコン$/:"");
  await expect(locator).toHaveAttribute("loading","lazy");
  await expect(locator).toHaveAttribute("decoding","async");
  await expect.poll(()=>locator.evaluate(image=>image.complete&&image.naturalWidth>0&&image.naturalHeight>0)).toBe(true);
  await expect(locator).toBeVisible();
}

test.beforeEach(async({page})=>{
  await isolateExternalRequests(page);
});

test("01 desktop Chromium first load shows the verified current version and playable counts",async({page})=>{
  await openReady(page);
  await expect(page.locator("#buildId")).toHaveText("Build 25247047");
  await expect(page.locator("body")).toHaveAttribute("data-build-state","current");
  await expect(page.locator("#dataStatus")).toHaveText("Build一致・配合データ照合済み");
  await expect(page.locator("#versionStatus")).toHaveText("現行版データを照合済み");
  await expect(page.locator("#gameVersion")).toHaveText("Palworld v1.0.5.102999");
  await expect(page.locator("#buildFreshness")).toContainText("クライアントBuild 25246127");
});

test("01b all 288 Pal icons decode from local same-origin assets",async({page})=>{
  const thirdPartyImages=[];
  page.on("request",request=>{
    if(request.resourceType()==="image"&&new URL(request.url()).origin!=="http://127.0.0.1:4173"){
      thirdPartyImages.push(request.url());
    }
  });
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  const icons=page.locator("#dexGrid .palmark-image");
  await expect(icons).toHaveCount(288);
  const attributes=await icons.evaluateAll(images=>images.map(image=>({
    src:image.getAttribute("src"),
    alt:image.getAttribute("alt"),
    loading:image.getAttribute("loading"),
    decoding:image.getAttribute("decoding"),
    resolved:image.currentSrc||image.src
  })));
  expect(attributes.every(({src})=>/^assets\/pal-icons\/[a-z0-9_]+\.png$/.test(src))).toBe(true);
  expect(attributes.every(({alt})=>alt==="")).toBe(true);
  expect(attributes.every(({loading,decoding})=>loading==="lazy"&&decoding==="async")).toBe(true);
  expect(attributes.every(({resolved})=>new URL(resolved).origin==="http://127.0.0.1:4173")).toBe(true);
  expect(new Set(attributes.map(({src})=>src)).size).toBe(287);
  await icons.evaluateAll(images=>images.forEach(image=>{image.loading="eager"}));
  await expect.poll(
    ()=>icons.evaluateAll(images=>images.filter(image=>image.complete&&image.naturalWidth>0&&image.naturalHeight>0).length),
    {timeout:30000}
  ).toBe(288);
  await expect(page.locator("#dexGrid .palmark.icon-error")).toHaveCount(0);
  expect(thirdPartyImages).toEqual([]);
});

test("01c icon URL validation rejects every non-local form",async({page})=>{
  await openReady(page);
  const result=await page.evaluate(()=>{
    const invalid=[
      "",
      "/assets/pal-icons/sheepball.png",
      "../assets/pal-icons/sheepball.png",
      "assets/pal-icons/../sheepball.png",
      "assets/pal-icons/SheepBall.png",
      "assets/pal-icons/sheepball.webp",
      "assets/pal-icons/sheepball.png?cache=1",
      "//example.com/assets/pal-icons/sheepball.png",
      "https://example.com/assets/pal-icons/sheepball.png",
      "data:image/png;base64,AA=="
    ];
    return {
      valid:validatedPalIcon("assets/pal-icons/sheepball.png","sheepball"),
      rejected:invalid.map(value=>{
        try{validatedPalIcon(value,"test");return false}catch{return true}
      })
    };
  });
  expect(result.valid).toBe("assets/pal-icons/sheepball.png");
  expect(result.rejected.every(Boolean)).toBe(true);
});

test("02 reload reconstructs all indexes",async({page})=>{
  await openReady(page);
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-data-state","ready");
  const state=await page.evaluate(()=>window.PalworldDataState);
  expect(state).toMatchObject({palCount:288,pairCount:41616,logicalRows:41617,error:null});
});

test("03 a warm browser cache cannot retain a bad replacement table",async({page})=>{
  await openReady(page);
  const oldCachedPayload={schemaVersion:1,pals:Array.from({length:299},(_,index)=>({id:`old-${index}`}))};
  await page.route("**/data/pals.verified.json?**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(oldCachedPayload)}));
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  await expect(page.locator("#palCount")).toHaveText("0形態");
  expect((await page.evaluate(()=>window.PalworldDataState)).error).toContain("SHA-256");
});

test("04 cache purge still loads the versioned dataset",async({page,context})=>{
  await openReady(page);
  await context.clearCookies();
  const session=await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.clearBrowserCache");
  const urls=[],compatibilityURLs=[];
  page.on("request",request=>{
    const url=new URL(request.url());
    if(url.pathname.includes("/data/")&&url.searchParams.has("dataset"))urls.push(url.href);
    if(url.pathname.endsWith("/data/current-compatibility.json"))compatibilityURLs.push(url.href);
  });
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-data-state","ready");
  expect(urls).toHaveLength(3);
  expect(urls.every(url=>url.includes("dataset=pw-1.0.1.100619-24181105-cad80fe15c38"))).toBe(true);
  expect(compatibilityURLs).toHaveLength(1);
  expect(new URL(compatibilityURLs[0]).searchParams.get("release")).toBe("20261019");
});

test("05 JSON fetch failure fails closed",async({page})=>{
  const pattern="**/data/verification.json?**";
  await page.route(pattern,route=>route.fulfill({status:503,body:"unavailable"}));
  await page.goto(SITE);
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  await expect(page.locator("#comboCount")).toHaveText("読込失敗");
  expect(await page.evaluate(()=>window.PalworldDataState.pairCount)).toBe(0);
  await page.unroute(pattern);
  await page.locator("#dataStatus").click();
  await expectReady(page);
});

test("06 corrupt JSON fails closed",async({page})=>{
  const pattern="**/data/pals.verified.json?**";
  await page.route(pattern,route=>route.fulfill({status:200,contentType:"application/json",body:"not-json"}));
  await page.goto(SITE);
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  await expect(page.locator("#dataStatus")).toContainText("データ検証失敗");
  expect((await page.evaluate(()=>window.PalworldDataState)).error).toContain("JSONが破損");
  await page.unroute(pattern);
  await page.locator("#dataStatus").click();
  await expectReady(page);
});

test("07 schema or app-data version mismatch fails closed",async({page})=>{
  const wrong={...verification,schemaVersion:999,appDataSchemaVersion:999};
  await page.route("**/data/verification.json?**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(wrong)}));
  await page.goto(SITE);
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  expect((await page.evaluate(()=>window.PalworldDataState)).error).toContain("スキーマ");
});

test("07b a replacement manifest cannot bless altered fixed-build data",async({page})=>{
  const altered=JSON.parse(fs.readFileSync(path.join(ROOT,"data/pals.verified.json"),"utf8"));
  altered.pals[0].jp="改変データ";
  const body=JSON.stringify(altered);
  const wrong={...verification,palDataSha256:crypto.createHash("sha256").update(body).digest("hex")};
  await page.route("**/data/verification.json?**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(wrong)}));
  await page.route("**/data/pals.verified.json?**",route=>route.fulfill({status:200,contentType:"application/json",body}));
  await page.goto(SITE);
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  expect((await page.evaluate(()=>window.PalworldDataState)).error).toContain("SHA-256");
});

for(const [claim,patch] of [
  ["client build identity",{sourceClientBuildId:"other"}],
  ["native runtime scope",{nativeRuntimeLivePakDataTablesReadDirectly:true}],
]){
  test(`07c ${claim} fails closed when altered`,async({page})=>{
    const wrong={...verification,...patch};
    await page.route("**/data/verification.json?**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(wrong)}));
    await page.goto(SITE);
    await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
    expect((await page.evaluate(()=>window.PalworldDataState)).error).toContain("確定配合表");
  });
}

test("08 Japanese-name search filters the Pal list",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("モコロン");
  await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
  await expect(page.locator("#dexGrid")).toContainText("Lamball");
});

test("09 English-name search filters the Pal list",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("Katress Ignis");
  await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
  await expect(page.locator("#dexGrid")).toContainText("クレメーナ");
});

test("09b exact form IDs disambiguate and find the two Gumoss forms",async({page})=>{
  await openReady(page);
  await page.locator("#parentA").click();
  await page.locator("#pickerSearch").fill("ナエモチ");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(2);
  await expect(page.locator('#pickerList [data-id="plantslime"] .form-id')).toHaveText("形態ID PlantSlime");
  await expect(page.locator('#pickerList [data-id="plantslime_flower"] .form-id')).toHaveText("形態ID PlantSlime_Flower");
  await page.locator("#pickerSearch").fill("PlantSlime_Flower");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(1);
  await expect(page.locator('#pickerList [data-id="plantslime_flower"]')).toContainText("ナエモチ");
});

test("09c Pal-list and picker filters honor aptitude presence and levels through 8",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexWork").selectOption("mining");
  await expect(page.locator("#dexCount")).toHaveText("57形態");
  await expect(page.locator("#dexGrid .pal-card")).toHaveCount(57);
  await page.locator("#dexWorkLevel").selectOption("8");
  await expect(page.locator("#dexCount")).toHaveText("1形態");
  await expect(page.locator('#dexGrid [data-id="domearmordragon"]')).toContainText("採掘Lv.8");
  await page.locator("#dexWorkLevel").selectOption("0");
  await page.locator("#dexWork").selectOption("");
  await page.locator("#dexVariant").selectOption("variant");
  await expect(page.locator("#dexCount")).toHaveText("84形態");
  await page.locator("#dexVariant").selectOption("all");
  await page.locator("#dexElement").selectOption("Fire");
  await expect(page.locator("#dexCount")).toHaveText("43形態");

  await page.locator('#tabs [data-tab="parents"]').click();
  await page.locator("#parentA").click();
  await page.locator("#pickerWork").selectOption("mining");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(57);
  await page.locator("#pickerLevel").selectOption("8");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(1);
  await expect(page.locator('#pickerList [data-id="domearmordragon"]')).toContainText("DomeArmorDragon");
});

test("10 selecting two parents produces a child from the table",async({page})=>{
  await openReady(page);
  await selectPal(page,"#parentA","sheepball");
  await selectPal(page,"#parentB","chickenpal");
  await expect(page.locator("#childSlot .jpname")).toHaveText("チョロゾウ");
  await expect(page.locator("#childSlot .enname")).toHaveText("Teafant");
  await expect(page.locator("#childSlot .form-id")).toHaveText("形態ID Ganesha");
});

test("11 reversing parent order preserves the result",async({page})=>{
  await openReady(page);
  await selectPal(page,"#parentA","sheepball");
  await selectPal(page,"#parentB","chickenpal");
  const before=await page.locator("#childSlot").evaluate(element=>[...element.querySelectorAll(".jpname,.enname,.no")].map(node=>node.textContent));
  await page.locator("#swapParents").click();
  await expect.poll(()=>page.locator("#childSlot").evaluate(element=>[...element.querySelectorAll(".jpname,.enname,.no")].map(node=>node.textContent))).toEqual(before);
});

test("11b all 41,328 playable parent pairs are invariant under reversal",async({page})=>{
  await openReady(page);
  const checked=await page.evaluate(()=>{
    let count=0;
    for(let first=0;first<pals.length;first++){
      for(let second=first;second<pals.length;second++){
        if(!isBreedableParent(pals[first])||!isBreedableParent(pals[second]))continue;
        const signature=result=>normalizedResultSignature(result.first,result.second,result.child,result.parent1Gender,result.parent2Gender);
        const forward=getResults(pals[first],pals[second]).map(signature);
        const reverse=getResults(pals[second],pals[first]).map(signature);
        if(JSON.stringify(forward)!==JSON.stringify(reverse)||forward.length===0)throw new Error(`parent-order mismatch: ${pals[first].uid}|${pals[second].uid}`);
        count++;
      }
    }
    return count;
  });
  expect(checked).toBe(41328);
});

test("12 gender-dependent breeding displays both exact conditions",async({page})=>{
  await openReady(page);
  await selectPal(page,"#parentA","catmage");
  await selectPal(page,"#parentB","foxmage");
  await expect(page.locator("#parentResults .result-row")).toHaveCount(2);
  const summaryIcons=page.locator("#childSlot .palmark-image");
  await expect(summaryIcons).toHaveCount(2);
  await expectLoadedPalIcon(summaryIcons.nth(0),{informative:true});
  await expectLoadedPalIcon(summaryIcons.nth(1),{informative:true});
  await expect(page.locator("#childSlot .palmark").first()).not.toHaveAttribute("aria-hidden");
  await expect(page.locator("#childSlot .palmark").last()).not.toHaveAttribute("aria-hidden");
  const dark=page.locator('#parentResults [data-child="foxmage_dark"]');
  const fire=page.locator('#parentResults [data-child="catmage_fire"]');
  await expect(dark).toContainText("フォレーオ");
  await expect(dark.locator(".note")).toHaveText("フォレーナ♀ × クレメーオ♂ の場合");
  await expect(fire).toContainText("クレメーナ");
  await expect(fire.locator(".note")).toHaveText("フォレーナ♂ × クレメーオ♀ の場合");
  await page.locator("#swapParents").click();
  await expect(page.locator("#parentA")).toContainText("フォレーナ");
  await expect(page.locator("#parentB")).toContainText("クレメーオ");
  await expect(page.locator('#parentResults [data-child="foxmage_dark"] .note')).toHaveText("フォレーナ♀ × クレメーオ♂ の場合");
  await expect(page.locator('#parentResults [data-child="catmage_fire"] .note')).toHaveText("フォレーナ♂ × クレメーオ♀ の場合");
});

test("13 copied result retains both gender conditions",async({page,context})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:"http://127.0.0.1:4173"});
  await openReady(page);
  await selectPal(page,"#parentA","catmage");
  await selectPal(page,"#parentB","foxmage");
  await page.locator("#swapParents").click();
  await page.locator("#copyParents").click();
  await expect(page.locator("#toast")).toContainText("コピーしました");
  const copied=(await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,"\n");
  expect(copied).toBe([
    "フォレーナ [FoxMage] + クレメーオ [CatMage] → フォレーオ [FoxMage_Dark]（フォレーナ♀ × クレメーオ♂ の場合）",
    "フォレーナ [FoxMage] + クレメーオ [CatMage] → クレメーナ [CatMage_Fire]（フォレーナ♂ × クレメーオ♀ の場合）"
  ].join("\n"));
});

test("14 child-to-parent tab roundtrips its rows",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="target"]').click();
  await expect(page.locator("#view-target")).toBeVisible();
  await selectPal(page,"#targetPick","sheepball");
  await expect(page.locator('#targetResults [data-child="sheepball"]')).not.toHaveCount(0);
  await expect(page.locator("#targetCount")).toContainText("組");
});

test("14b child-to-parent shows an honest empty result for native zero-candidate forms",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="target"]').click();
  for(const id of ["kingwhale","plantslime_flower"]){
    await selectPal(page,"#targetPick",id);
    await expect(page.locator("#targetCount")).toHaveText("0組");
    await expect(page.locator("#targetResults .result-row")).toHaveCount(0);
    await expect(page.locator("#targetResults")).toContainText("配合では入手できません");
    await expect(page.locator("#targetPick .form-id")).toContainText(id==="kingwhale"?"KingWhale":"PlantSlime_Flower");
  }
});

test("15 single-parent list has 287 eligible partners and groups gender outcomes",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="offspring"]').click();
  await selectPal(page,"#singleParentPick","catmage");
  await expect(page.locator("#offspringCount")).toHaveText("287組");
  await expect(page.locator("#offspringResults .result-row")).toHaveCount(287);
  const genderGroup=page.locator('#offspringResults [data-pair="catmage|foxmage"]');
  await expect(genderGroup).toHaveCount(1);
  await expect(genderGroup.locator(".offspring-option")).toHaveCount(2);
});

test("16 four-generation tree stops safely and retains gender labels",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="tree"]').click();
  await selectPal(page,"#treePick","catmage_fire");
  await page.locator("#treeDepth").selectOption("4");
  await expect(page.locator("#treeCanvas .tree-node")).not.toHaveCount(0);
  await expect(page.locator("#treeCanvas")).toContainText("必要性別");
  expect(await page.locator("#treeCanvas .tree-node").count()).toBeLessThanOrEqual(31);
});

test("16b parent-start tree supports depth, candidate navigation, and zoom controls",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="tree"]').click();
  await selectPal(page,"#treePick","catmage");
  await page.locator('[data-orient="parent"]').click();
  await expect(page.locator('[data-orient="parent"]')).toHaveClass(/active/);
  await page.locator("#treeDepth").selectOption("1");
  await expect(page.locator("#treeCanvas .tree-node")).toHaveCount(3);
  const rootNav=page.locator('#treeCanvas [data-nav="d"]').first();
  await expect(rootNav.locator("xpath=..").locator("span")).toContainText("1 /");
  await page.locator('#treeCanvas [data-nav="d"][data-d="1"]').first().click();
  await expect(page.locator('#treeCanvas [data-nav="d"]').first().locator("xpath=..").locator("span")).toContainText("2 /");
  await page.locator("#zoomIn").click();
  await expect(page.locator("#treeCanvas")).toHaveCSS("transform",/matrix\(1\.15/);
  await page.locator("#zoomReset").click();
  await expect(page.locator("#treeCanvas")).toHaveCSS("transform","matrix(1, 0, 0, 1, 0, 0)");
  await page.locator("#treeDepth").selectOption("4");
  expect(await page.locator("#treeCanvas .tree-node").count()).toBeGreaterThan(3);
});

test("16c local Pal icons are used in the picker and every main result view",async({page})=>{
  await openReady(page);

  await page.locator("#parentA").click();
  await page.locator("#pickerSearch").fill("sheepball");
  await expectLoadedPalIcon(page.locator('#pickerList [data-id="sheepball"] .palmark-image'));
  await page.locator('#pickerList [data-id="sheepball"]').click();
  await selectPal(page,"#parentB","chickenpal");
  await expectLoadedPalIcon(page.locator("#parentA .palmark-image"));
  await expectLoadedPalIcon(page.locator("#childSlot .palmark-image"));

  await page.locator('#tabs [data-tab="target"]').click();
  await selectPal(page,"#targetPick","sheepball");
  await expectLoadedPalIcon(page.locator("#targetResults .result-row .palmark-image").first());

  await page.locator('#tabs [data-tab="offspring"]').click();
  await selectPal(page,"#singleParentPick","sheepball");
  await expectLoadedPalIcon(page.locator("#offspringResults .result-row .palmark-image").first());

  await page.locator('#tabs [data-tab="tree"]').click();
  await selectPal(page,"#treePick","catmage_fire");
  await expectLoadedPalIcon(page.locator("#treeCanvas .tree-node .palmark-image").first());

  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("Katress Ignis");
  await expectLoadedPalIcon(page.locator('#dexGrid [data-id="catmage_fire"] .palmark-image'));
});

test("16d a broken local Pal icon falls back to its name mark",async({page})=>{
  await page.route("**/assets/pal-icons/sheepball.png",route=>route.fulfill({
    status:200,
    contentType:"image/png",
    body:"not-a-png"
  }));
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("モコロン");
  const card=page.locator('#dexGrid [data-id="sheepball"]');
  const image=card.locator(".palmark-image");
  const fallback=card.locator(".palmark-fallback");
  await expect(image).toBeHidden();
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveText("モコ");
  await expect(fallback).toHaveAttribute("aria-hidden","true");
  await expect(fallback).not.toHaveAttribute("role");
  await expect(fallback).not.toHaveAttribute("aria-label");
  await expect(card.locator(".palmark")).toHaveClass(/icon-error/);
});

const iphone13=devices["iPhone 13"];
test.describe("iPhone 13 emulation on Chromium",()=>{
  test.use({
    viewport:iphone13.viewport,
    screen:iphone13.screen,
    userAgent:iphone13.userAgent,
    deviceScaleFactor:iphone13.deviceScaleFactor,
    isMobile:iphone13.isMobile,
    hasTouch:iphone13.hasTouch
  });

  test("17 all main views remain operable without page overflow or console errors",async({page},testInfo)=>{
    const errors=[];
    page.on("console",message=>{if(message.type()==="error")errors.push(message.text())});
    page.on("pageerror",error=>errors.push(error.message));
    const expectNoPageOverflow=async()=>{
      const widths=await page.evaluate(()=>({
        viewport:document.documentElement.clientWidth,
        scroll:document.documentElement.scrollWidth
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.viewport+1);
    };

    await openReady(page);
    expect(await page.evaluate(()=>({
      touch:navigator.maxTouchPoints,
      ratio:devicePixelRatio,
      userAgent:navigator.userAgent
    }))).toMatchObject({touch:1,ratio:3});
    expect(await page.evaluate(()=>navigator.userAgent)).toContain("iPhone");
    await expectNoPageOverflow();

    await selectPal(page,"#parentA","sheepball");
    await selectPal(page,"#parentB","chickenpal");
    await expect(page.locator("#childSlot")).toContainText("チョロゾウ");
    await expectLoadedPalIcon(page.locator("#childSlot .palmark-image"));
    await expectNoPageOverflow();
    await page.screenshot({path:testInfo.outputPath("release-mobile.png"),fullPage:true});

    await page.locator('#tabs [data-tab="target"]').click();
    await selectPal(page,"#targetPick","kingwhale");
    await expect(page.locator("#targetCount")).toHaveText("0組");
    await expectNoPageOverflow();

    await page.locator('#tabs [data-tab="offspring"]').click();
    await selectPal(page,"#singleParentPick","sheepball");
    await expect(page.locator("#offspringCount")).toHaveText("287組");
    await expectNoPageOverflow();

    await page.locator('#tabs [data-tab="tree"]').click();
    await selectPal(page,"#treePick","catmage_fire");
    await page.locator("#treeDepth").selectOption("2");
    await expect(page.locator("#treeCanvas .tree-node")).not.toHaveCount(0);
    await expectNoPageOverflow();

    await page.locator('#tabs [data-tab="dex"]').click();
    await page.locator("#dexSearch").fill("Katress Ignis");
    await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
    await expectLoadedPalIcon(page.locator('#dexGrid [data-id="catmage_fire"] .palmark-image'));
    await expectNoPageOverflow();
    await page.waitForTimeout(100);
    expect(errors).toEqual([]);
  });
});

test("18 normal desktop feature flow has zero console or page errors",async({page},testInfo)=>{
  const errors=[];
  page.on("console",message=>{if(message.type()==="error")errors.push(message.text())});
  page.on("pageerror",error=>errors.push(error.message));
  await openReady(page);
  await selectPal(page,"#parentA","catmage");
  await selectPal(page,"#parentB","foxmage");
  for(const tab of ["target","offspring","tree","dex","parents"]){
    await page.locator(`#tabs [data-tab="${tab}"]`).click();
  }
  await page.waitForTimeout(250);
  expect(errors).toEqual([]);
  await page.screenshot({path:testInfo.outputPath("release-desktop.png"),fullPage:true});
});

test("19 a newly detected public build automatically removes current-build status",async({page})=>{
  await page.unroute("https://api.steamcmd.net/**");
  await page.route("https://api.steamcmd.net/**",route=>route.fulfill({
    status:200,
    contentType:"application/json",
    body:JSON.stringify({status:"success",data:{"2394010":{depots:{branches:{public:{buildid:"99999999"}}}}}})
  }));
  await openReady(page);
  await expect(page.locator("body")).toHaveAttribute("data-build-state","outdated");
  await expect(page.locator("#dataStatus")).toContainText("新ビルド検出");
  await expect(page.locator("#versionStatus")).toHaveText("確認済みの対応バージョン");
  await expect(page.locator("#buildFreshness")).toContainText("現行サーバーBuild 99999999");
});

test("20 child-to-parent renders every candidate without a hidden display cap",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="target"]').click();
  await selectPal(page,"#targetPick","catvampire");
  await expect(page.locator("#targetCount")).toHaveText("1,181組");
  await expect(page.locator("#targetResults .result-row")).toHaveCount(1181);
});

test("21 build lookup failure keeps verified data usable but removes current-build status",async({page})=>{
  await page.unroute("https://api.steamcmd.net/**");
  await page.route("https://api.steamcmd.net/**",route=>route.fulfill({status:503,body:"unavailable"}));
  await openReady(page);
  await expect(page.locator("body")).toHaveAttribute("data-build-state","unknown");
  await expect(page.locator("#dataStatus")).toContainText("現行ビルド確認不能");
  await expect(page.locator("#versionStatus")).toHaveText("確認済みの対応バージョン");
  await expect(page.locator("#palCount")).toHaveText("288形態");
});

test("22 every reverse, single-parent, and tree candidate is backed by the same table",async({page})=>{
  await openReady(page);
  const audit=await page.evaluate(()=>{
    const signature=result=>normalizedResultSignature(
      result.first,result.second,result.child,result.parent1Gender,result.parent2Gender
    );
    const source=new Set([...pairMap.values()].flatMap(rows=>rows.map(signature)));
    let reverseRows=0,parentRows=0,ancestorRows=0,descendantRows=0;
    for(const pal of pals){
      for(const result of parentsByChild.get(pal.uid)||[]){
        if(!source.has(signature(result))||result.child.uid!==pal.uid)throw new Error(`invalid reverse row: ${pal.uid}`);
        reverseRows++;
      }
      const groups=offspringByParent.get(pal.uid)||[];
      if(groups.length!==pals.length)throw new Error(`incomplete single-parent index: ${pal.uid}`);
      for(const group of groups){
        for(const result of group.results){
          if(!source.has(signature(result)))throw new Error(`invalid single-parent row: ${pal.uid}`);
          parentRows++;
        }
      }
      for(const result of orderedAncestorPairs(pal)){
        if(!source.has(signature(result))||result.child.uid!==pal.uid||!isBreedableParent(result.first)||!isBreedableParent(result.second))throw new Error(`invalid ancestor edge: ${pal.uid}`);
        ancestorRows++;
      }
      for(const result of orderedDescendantPairs(pal)){
        if(!source.has(signature(result))||!isBreedableParent(result.first)||!isBreedableParent(result.second))throw new Error(`invalid descendant edge: ${pal.uid}`);
        descendantRows++;
      }
    }
    return {sourceRows:source.size,reverseRows,parentRows,ancestorRows,descendantRows};
  });
  expect(audit).toEqual({
    sourceRows:41617,
    reverseRows:41617,
    parentRows:82946,
    ancestorRows:41329,
    descendantRows:82371
  });
});

test("23 Japanese input variants and two-parent searches find the same recipe",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  for(const query of ["もころん","ﾓｺﾛﾝ","Ｎｏ．００１"]){
    await page.locator("#dexSearch").fill(query);
    await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
    await expect(page.locator('#dexGrid [data-id="sheepball"]')).toBeVisible();
  }
  await page.locator("#dexSearch").fill("なえもち 花つき");
  await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
  await expect(page.locator('#dexGrid [data-id="plantslime_flower"] strong')).toContainText("花");
  await page.locator('#tabs [data-tab="target"]').click();
  await selectPal(page,"#targetPick","ganesha");
  await page.locator("#targetFilter").fill("もころん　タマコッコ");
  await expect(page.locator("#targetResults .result-row")).toHaveCount(1);
  await expect(page.locator("#targetResults .result-row")).toHaveAttribute("data-pair","chickenpal|sheepball");
});

test("24 non-breeding pals remain in the dex but cannot become parents",async({page})=>{
  await openReady(page);
  await page.locator("#parentA").click();
  await page.locator("#pickerSearch").fill("kingwhale");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(0);
  await expect(page.locator("#pickerList")).toContainText("見つかりませんでした");
  await page.locator("#pickerReset").click();
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(287);
  await page.keyboard.press("Escape");
  await expect(page.locator("#parentA")).toBeFocused();
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("kingwhale");
  const card=page.locator('#dexGrid [data-id="kingwhale"]');
  await expect(card).toContainText("配合牧場に配置不可");
  await expect(card.locator('[data-destination="offspring"]')).toHaveCount(0);
  await card.locator('[data-destination="target"]').click();
  await expect(page.locator("#view-target")).toBeVisible();
  await expect(page.locator("#targetResults")).toContainText("配合では入手できません");
  await expect(page.locator("#targetCount")).toHaveText("0組");
});

test("25 shared calculator links restore selections and reject invalid parents",async({page,context})=>{
  await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:"http://127.0.0.1:4173"});
  await openReady(page);
  await selectPal(page,"#parentA","sheepball");
  await selectPal(page,"#parentB","chickenpal");
  await page.locator("#shareView").click();
  const url=await page.evaluate(()=>navigator.clipboard.readText());
  expect(new URL(url).hash).toContain("view=parents");
  expect(new URL(url).hash).toContain("a=sheepball");
  await page.goto(url);
  await expectReady(page);
  await expect(page.locator("#childSlot .jpname")).toHaveText("チョロゾウ");
  await page.locator('#childActions [data-destination="parents"]').click();
  await expect(page.locator("#parentA .jpname")).toHaveText("チョロゾウ");
  await expect(page.locator("#parentB")).toContainText("パルを選択");
  await page.goto("/#view=parents&a=kingwhale&b=sheepball");
  await expectReady(page);
  await expect(page.locator("#parentA")).toContainText("パルを選択");
  await expect(page.locator("#parentB .jpname")).toHaveText("モコロン");
  await expect(page.locator("#childSlot")).not.toContainText("シェルガドラ");
  expect(await page.evaluate(()=>selected.a)).toBeNull();
  await page.goto("/#view=tree&tree=kingwhale&direction=parent");
  await expectReady(page);
  await expect(page.locator("#treeCanvas .tree-node")).toHaveCount(0);
});

test("26 a reverse recipe opens in the calculator and the tree begins centered",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="target"]').click();
  await selectPal(page,"#targetPick","sheepball");
  await page.locator("#targetResults [data-open-pair]").first().click();
  await expect(page.locator("#view-parents")).toBeVisible();
  await expect(page.locator("#childSlot .jpname")).toHaveText("モコロン");
  await page.locator('#childActions [data-destination="tree"]').click();
  await expect(page.locator("#view-tree")).toBeVisible();
  const root=await page.locator("#treeCanvas .tree-node").first().boundingBox();
  const viewport=await page.locator("#treeViewport").boundingBox();
  expect(Math.abs(root.x+root.width/2-(viewport.x+viewport.width/2))).toBeLessThan(3);
  await page.locator("#zoomFit").click();
  const canvas=await page.locator("#treeCanvas").boundingBox();
  expect(canvas.width).toBeLessThanOrEqual(viewport.width-28);
  expect(canvas.height).toBeLessThanOrEqual(viewport.height-45);
  await page.locator("#zoomReset").click();
  await expect(page.locator("#zoomReset")).toHaveText("100%");
});

test("27 reopening a picker resets restrictive filters and traps keyboard focus",async({page})=>{
  await openReady(page);
  await page.locator("#parentA").click();
  await page.locator("#pickerWork").selectOption("mining");
  await page.locator("#pickerLevel").selectOption("8");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(1);
  await page.locator("#pickerClose").click();
  await page.locator("#parentB").click();
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(287);
  await expect(page.locator("#pickerWork")).toHaveValue("");
  await expect(page.locator("#pickerLevel")).toBeDisabled();
  await expect(page.locator("#pickerTitle")).toHaveText("親Bを選択");
  await page.locator("#pickerClose").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#pickerList .picker-item").last()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#pickerClose")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#parentB")).toBeFocused();
});

test("28 the verified current English name is searchable in the dex and picker",async({page})=>{
  await openReady(page);
  await page.locator('#tabs [data-tab="dex"]').click();
  await page.locator("#dexSearch").fill("Snock Terra");
  await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
  await expect(page.locator('#dexGrid [data-id="elecsnail_ground"] .enname')).toHaveText("Snock Terra");
  await page.locator('#tabs [data-tab="parents"]').click();
  await page.locator("#parentA").click();
  await page.locator("#pickerSearch").fill("Snock Terra");
  await expect(page.locator("#pickerList .picker-item")).toHaveCount(1);
  await page.locator('#pickerList [data-id="elecsnail_ground"]').click();
  await expect(page.locator("#parentA .enname")).toHaveText("Snock Terra");
});

test("29 replacing the current compatibility manifest fails closed and supports retry",async({page})=>{
  await openReady(page);
  const original=JSON.parse(fs.readFileSync(path.join(ROOT,"data/current-compatibility.json"),"utf8"));
  const altered={...original,compatibleServerBuildId:"99999999"};
  const pattern="**/data/current-compatibility.json?**";
  await page.route(pattern,route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(altered)}));
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-data-state","error");
  await expect(page.locator("#dataStatus")).toContainText("データ検証失敗");
  await expect(page.locator("#palCount")).toHaveText("0形態");
  const state=await page.evaluate(()=>window.PalworldDataState);
  expect(state.pairCount).toBe(0);
  expect(state.error).toContain("現行版照合情報のSHA-256");
  await page.unroute(pattern);
  await page.locator("#dataStatus").click();
  await expectReady(page);
  await expect(page.locator("#gameVersion")).toHaveText("Palworld v1.0.5.102999");
});

test("30 a client-only public update removes the current-build status",async({page})=>{
  await page.unroute("https://api.steamcmd.net/**");
  await page.route("https://api.steamcmd.net/**",route=>route.fulfill({
    status:200,contentType:"application/json",
    body:JSON.stringify({status:"success",data:{"2394010":{depots:{branches:{public:{buildid:"25247047"}}}},"1623730":{depots:{branches:{public:{buildid:"99999999"}}}}}})
  }));
  await openReady(page);
  await expect(page.locator("body")).toHaveAttribute("data-build-state","outdated");
  await expect(page.locator("#buildFreshness")).toContainText("現行クライアントBuild 99999999");
  await expect(page.locator("#versionStatus")).toHaveText("確認済みの対応バージョン");
});

test("31 a missing client Build never labels the dataset as current",async({page})=>{
  await page.unroute("https://api.steamcmd.net/**");
  await page.route("https://api.steamcmd.net/**",route=>route.fulfill({
    status:200,contentType:"application/json",
    body:JSON.stringify({status:"success",data:{"2394010":{depots:{branches:{public:{buildid:"25247047"}}}}}})
  }));
  await openReady(page);
  await expect(page.locator("body")).toHaveAttribute("data-build-state","unknown");
  await expect(page.locator("#buildFreshness")).toContainText("クライアント");
  await expect(page.locator("#palCount")).toHaveText("288形態");
});

for(const mode of ["light","dark"])test(`32 pixel layout: all five views and picker across viewport widths (${mode})`,async({page},testInfo)=>{
  await page.emulateMedia({colorScheme:mode});
  test.setTimeout(180_000);
  const sizes=[[320,700],[360,780],[390,844],[430,932],[600,900],[601,900],[768,1024],[844,390],[900,900],[901,900],[1024,768],[1440,1000]];
  const measurements=[];
  const check=async(label,width)=>{
    const report=await page.evaluate(label=>{
      const vp=document.documentElement.clientWidth;
      const visible=el=>!!el&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=="hidden";
      const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};
      const errors=[];
      const el=(id)=>document.querySelector(id);
      const tabs=[...document.querySelectorAll("#tabs button")].map(b=>({label:b.textContent.trim(),...rect(b)}));
      for(const t of tabs){if(t.x<-.75||t.right>vp+.75)errors.push("tab clipped: "+t.label);if(t.height<43.9)errors.push("tab height: "+t.label);}
      const view=document.querySelector(".view:not([hidden])");
      const controls=[...document.querySelectorAll(".hero-side .share-button,#themeSelect,.view:not([hidden]) .action,.view:not([hidden]) .result-open,.view:not([hidden]) .text-action,.view:not([hidden]) .seg button,.view:not([hidden]) select,#pickerModal.open .filters select,#pickerModal.open .filters .action,#pickerModal.open #pickerClose")].filter(visible).filter(x=>!x.closest(".tree-canvas"));
      for(const c of controls){const r=rect(c);if(r.height<43.9)errors.push("control height: "+(c.id||c.textContent.trim())+" "+r.height);if(r.x<-.75||r.right>vp+.75)errors.push("control clipped: "+(c.id||c.textContent.trim()));}
      const names=[...view.querySelectorAll(".jpname,.pal-inline strong,.pal-card strong")].filter(visible);
      for(const n of names){if(n.closest(".tree-canvas"))continue;const parent=n.closest(".slot,.pal-inline,.pal-card");const nr=rect(n),pr=rect(parent);if(nr.x<pr.x-.75||nr.right>pr.right+.75||n.scrollWidth>n.clientWidth+1)errors.push("name overflow: "+n.textContent);}
      const panels=[...document.querySelectorAll(".hero,.audit-notice,#tabs,.howto,.view:not([hidden]),.info-box,.site-footer")].filter(visible).map(n=>({name:n.id||n.className,...rect(n)}));
      for(const p of panels)if(p.x<-.75||p.right>vp+.75)errors.push("panel overflow: "+p.name);
      const scrollWidth=document.documentElement.scrollWidth;
      if(scrollWidth>vp+1)errors.push("page overflow "+scrollWidth+"/"+vp);
      if(document.body.dataset.buildState==="current"){
        const sample=document.createElement("span");sample.style.color="var(--muted)";document.body.append(sample);
        const expected=getComputedStyle(sample).color;sample.remove();
        if(getComputedStyle(el("#buildFreshness")).color!==expected)errors.push("normal build warning color");
      }
      // Inspect actual line boxes rather than only the enclosing element rectangle.
      const textTargets=[...document.querySelectorAll("#tabs button,.hero-side .share-button,.view:not([hidden]) .action,.view:not([hidden]) .result-open,.view:not([hidden]) .text-action,.view:not([hidden]) .jpname,.view:not([hidden]) .pal-inline strong,#pickerModal.open .picker-item strong")].filter(visible).filter(x=>!x.closest(".tree-canvas"));
      for(const target of textTargets){
        const bounds=target.getBoundingClientRect();
        const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);
        for(let node=walker.nextNode();node;node=walker.nextNode()){
          if(!node.textContent.trim()||!visible(node.parentElement))continue;
          const range=document.createRange();range.selectNodeContents(node);
          for(const line of range.getClientRects()){
            if(line.width&& (line.left<bounds.left-1||line.right>bounds.right+1||line.top<bounds.top-2||line.bottom>bounds.bottom+2))errors.push("text line clipped: "+target.textContent.trim());
          }
        }
      }
      const group=view.querySelector(".result-row.grouped");
      if(group&&vp<=600){
        const options=[...group.querySelectorAll(".offspring-option")].map(rect);
        if(options.length===2&&Math.abs(options[0].y-options[1].y)>1)errors.push("gender options not aligned");
      }
      if(label==="tree"){
        const canvas=rect(el("#treeCanvas")),viewport=rect(el("#treeViewport"));
        if(canvas.width>viewport.width-27||canvas.height>viewport.height-43)errors.push("fit tree exceeds viewport: "+canvas.width+"x"+canvas.height);
      }
      if(label==="picker"){
        const d=rect(el(".dialog")),p=rect(el("#pickerList"));
        if(d.x<-.75||d.right>vp+.75||p.width<100||p.height<70)errors.push("picker unusable "+JSON.stringify({d,p}));
      }
      return {label,viewport:vp,scrollWidth,tabs,panels,controlCount:controls.length,minControlHeight:Math.min(...controls.map(c=>rect(c).height)),errors};
    },label);
    measurements.push({mode,width,...report});
    expect(report.errors,JSON.stringify({width,label,errors:report.errors})).toEqual([]);
  };
  const show=async(hash,selector)=>{
    await page.evaluate(hash=>{location.hash=hash},hash);
    await expect(page.locator(selector)).toBeVisible();
    await page.evaluate(()=>window.scrollTo(0,0));
  };
  for(const [width,height] of sizes){
    await page.setViewportSize({width,height});
    await page.goto("/#view=parents&a=catmage&b=foxmage");
    await expectReady(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme",mode);
    await expect(page.locator("body")).toHaveAttribute("data-build-state","current");
    await expect(page.locator("#parentResults .result-row")).toHaveCount(2);
    await page.evaluate(()=>window.scrollTo(0,0));
    await check("parents",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-parents.png"),fullPage:true,animations:"disabled"});
    await show("view=target&target=ganesha&q=sheepball%20chickenpal","#view-target");
    await expect(page.locator("#targetResults .result-row")).toHaveCount(1);
    await check("target",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-target.png"),fullPage:true,animations:"disabled"});
    await show("view=offspring&parent=catmage&q=foxmage","#view-offspring");
    await expect(page.locator("#offspringResults .result-row.grouped")).toHaveCount(1);
    await check("offspring",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-offspring.png"),fullPage:true,animations:"disabled"});
    await show("view=tree&tree=catmage_fire&depth=4","#view-tree");
    await expect(page.locator("#treeCanvas .tree-node").first()).toBeVisible();
    await page.locator("#zoomFit").click();
    await check("tree",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-tree.png"),fullPage:true,animations:"disabled"});
    await show("view=dex&q=kingwhale","#view-dex");
    await expect(page.locator("#dexGrid .pal-card")).toHaveCount(1);
    await check("dex",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-dex.png"),fullPage:true,animations:"disabled"});
    await show("view=parents&a=plantslime_flower&b=catmage","#view-parents");
    await expect(page.locator("#parentA")).toContainText("花付き");
    await check("long-name",width);
    await page.locator("#parentA").click();
    await expect(page.locator("#pickerModal")).toHaveClass(/open/);
    await page.locator("#pickerSearch").fill("plantslime");
    await expect(page.locator("#pickerList .picker-item")).toHaveCount(2);
    await check("picker",width);
    if(width===390||width===1440)await page.screenshot({path:testInfo.outputPath("release-pixel-"+mode+"-"+width+"-picker.png"),animations:"disabled"});
    await page.keyboard.press("Escape");
  }
  fs.writeFileSync(testInfo.outputPath("release-pixel-"+mode+"-metrics.json"),JSON.stringify(measurements,null,2)+"\n");
});

const THEME_KEY="palworld-hub.theme";
async function expectTheme(page,mode,preference){
  const root=page.locator("html");
  await expect(root).toHaveAttribute("data-theme",mode);
  await expect(root).toHaveAttribute("data-theme-preference",preference);
  await expect(page.locator("#themeSelect")).toHaveValue(preference);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content",mode==="dark"?"#0b1420":"#f3f7f9");
  expect(await root.evaluate(el=>getComputedStyle(el).colorScheme)).toBe(mode);
}

test("33 theme: system changes, manual override, persistence and unchanged selection",async({page,context})=>{
  await page.emulateMedia({colorScheme:"light"});
  await page.goto("/#view=parents&a=sheepball&b=chickenpal");
  await expectReady(page);
  await expectTheme(page,"light","system");
  const original=await page.evaluate(()=>({hash:location.hash,child:document.querySelector("#childSlot .jpname").textContent,icons:[...document.querySelectorAll(".equation img")].map(x=>x.src)}));
  await page.emulateMedia({colorScheme:"dark"});
  await expectTheme(page,"dark","system");
  await page.locator("#themeSelect").selectOption("light");
  await expectTheme(page,"light","light");
  await page.emulateMedia({colorScheme:"light"});
  await page.emulateMedia({colorScheme:"dark"});
  await expectTheme(page,"light","light");
  expect(await page.evaluate(key=>localStorage.getItem(key),THEME_KEY)).toBe("light");
  await page.reload();
  await expectReady(page);
  await expectTheme(page,"light","light");
  const other=await context.newPage();
  await isolateExternalRequests(other);
  await other.emulateMedia({colorScheme:"light"});
  await other.goto("/");
  await expectReady(other);
  await expectTheme(other,"light","light");
  await page.locator("#themeSelect").selectOption("dark");
  await expectTheme(page,"dark","dark");
  await expectTheme(other,"dark","dark");
  await page.locator("#themeSelect").selectOption("system");
  await expectTheme(page,"dark","system");
  await expectTheme(other,"light","system");
  expect(await page.evaluate(key=>localStorage.getItem(key),THEME_KEY)).toBeNull();
  await page.emulateMedia({colorScheme:"light"});
  await expectTheme(page,"light","system");
  expect(await page.evaluate(()=>({hash:location.hash,child:document.querySelector("#childSlot .jpname").textContent,icons:[...document.querySelectorAll(".equation img")].map(x=>x.src)}))).toEqual(original);
  await other.close();
});

test("34 theme: malformed or unavailable local storage never breaks the calculator",async({page})=>{
  await page.emulateMedia({colorScheme:"dark"});
  await page.addInitScript(()=>{
    Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Storage unavailable","SecurityError")}});
  });
  await openReady(page);
  await expectTheme(page,"dark","system");
  await page.locator("#themeSelect").selectOption("light");
  await expectTheme(page,"light","light");
  await page.locator("#themeSelect").selectOption("system");
  await expectTheme(page,"dark","system");
});

test("35 theme: invalid saved preference falls back to OS",async({page})=>{
  await page.emulateMedia({colorScheme:"light"});
  await page.addInitScript(()=>localStorage.setItem("palworld-hub.theme","invalid"));
  await openReady(page);
  await expectTheme(page,"light","system");
});

test("36 theme: text contrast on major surfaces in both modes",async({page},testInfo)=>{
  await openReady(page);
  const measures=[];
  for(const mode of ["light","dark"]){
    await page.locator("#themeSelect").selectOption(mode);
    await expectTheme(page,mode,mode);
    const report=await page.evaluate(()=>{
      const style=getComputedStyle(document.documentElement);
      const rgb=name=>{
        let h=style.getPropertyValue("--"+name).trim().replace("#","");
        if(h.length===3)h=[...h].map(x=>x+x).join("");
        if(h.length!==6)throw new Error("Expected opaque color token "+name+": "+h);
        return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255);
      };
      const l=name=>rgb(name).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
      const pairs=[
        ["text","bg"],["brand-text","bg"],["muted","bg"],["footer-text","bg"],["footer-link","bg"],
        ["text","panel-gradient-start"],["text","panel-gradient-end"],["muted","panel-gradient-start"],["muted","panel-gradient-end"],["eyebrow","panel-gradient-end"],
        ["badge-text","badge-fill"],["good","good-fill"],["warn","warn-fill"],["audit-heading","audit-fill"],["muted","audit-fill"],
        ["accent","tab-selected-fill"],["muted","tab-hover"],["step-text","bg"],["tab-number","bg"],
        ["text","slot-fill"],["slot-label","slot-fill"],["muted","slot-fill"],["accent","slot-fill"],["text","child-fill"],["accent","child-fill"],["muted","child-fill"],
        ["primary-text","accent"],["primary-text","primary-hover"],["control-text","control-fill"],["control-text","control-hover"],["select-text","select-fill"],
        ["text","result-fill"],["muted","result-fill"],["number-text","result-fill"],["warn","result-fill"],["result-action-text","result-fill"],["result-action-text","result-action-hover"],
        ["text","option-fill"],["warn","option-fill"],["text","pick-fill"],["muted","pick-fill"],["accent","pick-chip"],["empty-heading","panel-gradient-end"],
        ["text","input-fill"],["placeholder-input","input-fill"],["tag-text","tag-fill"],["accent","element-fill"],
        ["text","dex-card-fill"],["detail-text","dex-card-fill"],["accent","segment-active"],["text","tree-node-fill"],["tree-role","tree-node-fill"],
        ["gender-text","gender-fill"],["warn","condition-fill"],["text","dialog-fill"],["text","picker-fill"],["muted","picker-fill"],["picker-number","picker-fill"],
        ["toast-text","toast-fill"],["info-heading","info-fill"],["info-subheading","info-fill"],["accent","info-fill"]
      ];
      return pairs.map(([foreground,background])=>{const a=l(foreground),b=l(background);return {foreground,background,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}});
    });
    measures.push({mode,report});
    expect(report.filter(x=>x.ratio<4.5),JSON.stringify({mode,failures:report.filter(x=>x.ratio<4.5)})).toEqual([]);
  }
  fs.writeFileSync(testInfo.outputPath("release-theme-contrast.json"),JSON.stringify(measures,null,2)+"\n");
});
