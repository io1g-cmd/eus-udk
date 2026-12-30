<?php
declare(strict_types=1);

/**
 * myeus.com marketing front.
 * Any query string is reserved for EUS boot (index.html) — never consume it here.
 */
$qs = $_SERVER['QUERY_STRING'] ?? '';
if ($qs !== '') {
    header('Location: index.html?' . $qs, true, 302);
    header('Cache-Control: no-store');
    exit;
}

$brandShort = 'EUS';
$brandFull  = 'Electronic United System';
$year       = (int) date('Y');
require_once __DIR__ . '/site/updates.php';

?><!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= htmlspecialchars($brandFull, ENT_QUOTES, 'UTF-8') ?> · <?= htmlspecialchars($brandShort, ENT_QUOTES, 'UTF-8') ?></title>
  <meta name="description" content="Electronic United System — hold your own light over data, keep custody of what is stored and executed, and let shared human baselines review what must stay out of the dark.">
  <meta name="theme-color" content="#07080a">
  <link rel="icon" type="image/png" sizes="32x32" href="site/brand/favicon-32.png">
  <link rel="apple-touch-icon" href="site/brand/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Outfit:wght@300;400;500;600&display=swap" rel="stylesheet" media="print" onload="this.media='all'">
  <noscript><link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Outfit:wght@300;400;500;600&display=swap" rel="stylesheet"></noscript>
  <link rel="stylesheet" href="site/css/main.css?v=20">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>

  <header class="top">
    <div class="top__mark" aria-hidden="true">
      <img src="site/brand/eus-cross-badge-64.png" width="28" height="28" alt="">
    </div>
    <p class="top__sig"><?= htmlspecialchars($brandShort, ENT_QUOTES, 'UTF-8') ?></p>
    <nav class="top__nav" aria-label="Sections">
      <a href="#updates">News</a>
      <a href="#lights">Lights</a>
      <a href="#charter">Charter</a>
    </nav>
  </header>

  <main id="main">
    <!-- Landing: brand-first, key visual as supporting tableau (not full-bleed subject) -->
    <section class="hero" aria-labelledby="hero-title">
      <div class="type-field" aria-hidden="true">
        <span class="glyph g1">克明俊德</span>
        <span class="glyph g2">光被四表</span>
        <span class="glyph g3">光被四表</span>
        <span class="glyph g4">明明德</span>
      </div>

      <div class="hero__copy">
        <p class="eyebrow">
          <img class="eyebrow__seal" src="site/brand/eus-cross-badge-64.png" width="18" height="18" alt="">
          <span><?= htmlspecialchars($brandShort, ENT_QUOTES, 'UTF-8') ?></span>
        </p>
        <h1 id="hero-title"><?= htmlspecialchars($brandFull, ENT_QUOTES, 'UTF-8') ?></h1>
        <p class="lede">
          EUS is a consensus meta system. What you place here stays yours. You see what enters, you decide what stays, you choose whose word counts, and the light is in the space you enter.
        </p>
        <div class="cta-row">
          <span class="enter-split">
            <a class="btn btn--solid" id="enter-eus" href="index.html" title="Open the stable web build">Stable Web</a>
            <a class="btn btn--live" href="https://github.com/io1g-cmd/eus-udk" target="_blank" rel="noopener noreferrer" title="Live development on GitHub">Live dev</a>
          </span>
          <a class="btn btn--ghost" href="#updates">Latest Update</a>
        </div>
        <p class="cite-line" lang="zh-Hans">
          <span class="cite-line__pixel">書 · 堯典</span>
          <span class="cite-line__zh">「克明俊德」「光被四表，格于上下」</span>
        </p>
      </div>

      <figure class="hero__tableau">
        <picture>
          <source srcset="site/brand/eus-key-visual-agents.webp?v=42" type="image/webp">
          <img
            class="hero__kv"
            src="site/brand/eus-key-visual-agents.png?v=42"
            width="864"
            height="1049"
            alt="Two operators with tactical flashlights and deep-blue cross patches — EUS key visual."
            decoding="async"
            fetchpriority="high">
        </picture>
        <figcaption class="sr-only">
          Brand key visual: two operators with tactical flashlights and the deep-blue cross.
        </figcaption>
      </figure>
      <canvas class="hero__beams" id="hero-beams" aria-hidden="true"></canvas>
    </section>

    <section class="updates" id="updates" aria-labelledby="updates-title">
      <div class="updates__panel">
        <p class="section-kicker" lang="zh-Hans">
          <span class="pixel">論語 · 為政</span>
          <span class="pixel-soft">溫故而知新</span>
        </p>
        <div class="updates__head">
          <span class="updates__verse" aria-hidden="true" lang="zh-Hant">溫故而知新</span>
          <h2 id="updates-title">Latest updates</h2>
        </div>
        <ol class="update-list" id="update-list">
          <?php foreach (eus_updates() as $row) { echo eus_update_item($row); } ?>
        </ol>
        <nav class="update-pager" id="update-pager" aria-label="Updates">
          <button type="button" data-dir="-1">Previous</button>
          <button type="button" data-dir="1">Next</button>
        </nav>
      </div>
    </section>

    <!-- Lights: many colors, one work — drive out concealment -->
    <section class="lights" id="lights" aria-labelledby="lights-title">
      <div class="lights__stage" aria-hidden="true">
        <canvas id="light-canvas" width="1200" height="640"></canvas>
      </div>

      <div class="lights__panel">
        <p class="section-kicker" lang="zh-Hans">
          <span class="pixel">易 · 晉</span>
          <span class="pixel-soft">君子以自昭明德</span>
        </p>
        <h2 id="lights-title">Many colors of light. One labor: the dark yields.</h2>
        <p class="body">
          Some beams are steady; some dazzle. <?= htmlspecialchars($brandShort, ENT_QUOTES, 'UTF-8') ?> does not crown a single sealed oracle.
          It helps you notice, compare, and keep custody — what is stored, what is run — while public floors of review stay human, local, and alive to the age.
        </p>

        <ul class="light-cards">
          <li>
            <span class="dot dot--true" aria-hidden="true"></span>
            <h3>True measure</h3>
            <p class="pixel-cite" lang="zh-Hans">大學 · 致知在格物</p>
            <p>Investigate the thing itself. Instruments assist recognition; they do not replace the keeper of the record.</p>
          </li>
          <li>
            <span class="dot dot--false" aria-hidden="true"></span>
            <h3>Counterfeit glare</h3>
            <p class="pixel-cite" lang="zh-Hans">論語 · 鄉願，德之賊也</p>
            <p>A pleasing glow that empties virtue still fails under shared sight. False light is named so it can be set aside.</p>
          </li>
          <li>
            <span class="dot dot--broker" aria-hidden="true"></span>
            <h3>The whispering go-between</h3>
            <p class="pixel-cite" lang="zh-Hans">詩 · 巷伯 · 取彼譖人</p>
            <p>Slanderers and occult brokers prefer the gap between parties. Common light narrows that gap until the middle dark shows.</p>
          </li>
          <li>
            <span class="dot dot--trust" aria-hidden="true"></span>
            <h3>Trust grows in years</h3>
            <p class="pixel-cite" lang="zh-Hans">論語 · 人而無信，不知其可也</p>
            <p>Credit widens with real ties. Sudden ages that do not match a life already known invite caution — as communities have always done.</p>
          </li>
        </ul>

        <blockquote class="closing">
          <p lang="zh-Hans" class="closing__zh pixel">知人則哲 · 書 · 皋陶謨</p>
          <p class="closing__en">
            To know persons is wisdom. <?= htmlspecialchars($brandShort, ENT_QUOTES, 'UTF-8') ?> stands with open rails when they serve clarity,
            and leaves the last word on each claim with you — under baselines the living can still revise.
          </p>
        </blockquote>
      </div>
    </section>
    <section class="matters" id="matters" aria-labelledby="matters-title">
      <div class="matters__panel">
        <p class="section-kicker" lang="zh-Hans">
          <span class="pixel">紀錄在外</span>
          <span class="pixel-soft">共識自選</span>
        </p>
        <h2 id="matters-title">Signatures outlive the program.</h2>
        <p class="body">
          Chat, photos, documents, feeds, reviews, sign-in, and assistants keep the record inside the program. Leave or upgrade, and the record does not come with you. A network with only one consensus makes every person share one count.
          Here the signature stays outside the program. Another program can read it. You choose which signatures count. What you sign in your own place stays your word. A new tool adds a signature beside what is already there.
        </p>
        <ol class="matter-grid">
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">貨</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="12" height="12"/><path d="M17 17h11"/><circle cx="21" cy="17" r="1.4" fill="currentColor" stroke="none"/><circle cx="28" cy="17" r="1.4" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>A cargo</h3>
            <p>The goods are one thing. The seller signs the release. The ship signs the passage. The port signs arrival. The insurer signs the cover. The buyer signs receipt. Open the cargo, and every handoff stands in one place. The goods remain at sea or in store. Each party signs only their station. A customs post can sign entry or exit on the same goods. A scanner, an officer, and a model each sign their own part and can read the others. The channel is the record, so the device, the person, and the model need not share one program.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">相</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="20" r="3"/><circle cx="8" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="24" cy="12" r="1.5" fill="currentColor" stroke="none"/><path d="M8 12h5M19 12h5M16 17V9"/></svg>
            </div>
            <h3>A topic</h3>
            <p>Sharing a picture is a small use, and a drive already does it well. A topic is a public path: every post, and every reply under it, is its own signed record, and only its author can replace it. From there the same ground carries a live scene, a vote, a check-in, or a pin on a shop. Friends meet in that space, not inside one app’s album: who is there, who is coming, and where it is, stay with the people who signed them.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">檔</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5h10l6 6v16H8z"/><path d="M18 5v6h6M11 16h10M11 20h7"/></svg>
            </div>
            <h3>A work</h3>
            <p>A book is one path, and each section is its own record. The people you count can sign a section into shape, and the next section can count a different set. Your signature on their section is a voice in their field: you are part of the place they run. The place you run is only the voices you chose to count, heard together as one. What is kept stays addressable without a host, and you open only the section you need, so the work has no fixed ceiling. A new editor reads those records. It does not become them.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">智</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="16" r="6"/><path d="M19 12h6v4h-4M19 20h6"/><circle cx="22" cy="22" r="1.5" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>Human wit</h3>
            <p>Wit begins in the human spirit — insight, craft, and the spark that invents a better next step. Platforms bury that life inside their product and cut you off from your own field when you leave. Here the signed field already moves from person to person. EUS is the ground where that wit stays yours: you invite helpers into the reach you set — a person, a workshop, a model as kindling — and each writes only as itself, never as you, never holding your key. What you do not count, it does not get. AI may fan the flame; it is not the flame. A public chain would lay the same raw field open to everyone; EUS keeps custody with the living mind that signed.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">日</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="8" width="18" height="16" rx="1"/><path d="M7 13h18M12 6v4M20 6v4"/><circle cx="16" cy="19" r="1.6" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>A day</h3>
            <p>A day can be a calendar you share with a community, or a schedule that is only yours. Each layer of a record carries its own privacy, and the layers do not run out. Any calendar program can show, at once, what is private, what belongs to one circle, and the day as you count your whole world. Those layers stay distinct, so one of them moving does not flatten the others. The day stays live.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">程</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="20" height="14" rx="1"/><path d="M6 11h20M12 25h8M16 21v4"/></svg>
            </div>
            <h3>The public field</h3>
            <p>Hub is not an app store. A program, a device’s firmware, a text, or a picture is the same kind of signed public record, so friends can open the same one because you both count it, not because a store handed each of you a private copy. You count the signatures that choose which one you keep or run. Your other records stay when you count a different one. What you run does not hold your key, and it does not become the record it reads.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">證</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="14" r="6"/><path d="M16 20v6M12 26h8"/><circle cx="16" cy="14" r="1.6" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>A key</h3>
            <p>Who you are is signed in your own place, where only your latest signature speaks. An app may ask you to sign. It does not hold your key. From that key you can grant a path, an action, how far it may be passed on, and when it ends. The grant never signs as you. Any machine that counts you can check it, on a device, a document, or any other record.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">評</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M16 6 18.5 13H26l-6 4.5 2.2 6.5L16 19.8 9.8 24 12 17.5 6 13h7.5z"/></svg>
            </div>
            <h3>Reviews</h3>
            <p>A review of a meal, a second-hand thing, or a bulk lot is a signature, not a score owned by an app. These come from people in the circles you actually know, not from a stranger, and the link between who they are and what they signed stays open. The number on screen is a program over the reviewers you count. The reviews remain when that program changes.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">帖</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="6" width="18" height="20" rx="1"/><circle cx="12" cy="12" r="2"/><path d="M16 11h6M11 17h10M11 21h7"/></svg>
            </div>
            <h3>A feed</h3>
            <p>Within the people you count, what was signed is still there to open. You sort and group it as you like. A model can count across those records and sign that count as its own run, not as you. What you share is a separate signature for each person you address. The feed is a program. It can change, and you can still read the whole of your own trust, faithfully.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">友</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="16" r="2.4"/><path d="M16 13.6 8 8M16 13.6 24 8M16 18.4V26"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="24" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="16" cy="26" r="1.5" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>A space of your own</h3>
            <p>A public live is only the open form. The same live record can be what you are doing now, a game open or a book open, shown to the people you grant, and they see it without being able to change it. The kernel can also share the desktop itself: the whole EUS screen, or one program on it, and only after both of you agree. In that space you and a friend are on the same ground, so distance is no longer a platform’s distance. A crowd network caps friendship in order to police everyone. Here the tie is private and direct, so each person’s friendships have no such cap. You can still see who introduced whom, and narrow your count. Their signatures remain.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">訊</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10h12a2 2 0 0 1 2 2v6H10l-4 3v-3"/><circle cx="22" cy="20" r="1.4" fill="currentColor" stroke="none"/><circle cx="26" cy="20" r="1.4" fill="currentColor" stroke="none"/></svg>
            </div>
            <h3>Messages</h3>
            <p>Chats in WhatsApp, WeChat, or iMessage stay inside that app. Leave it, and the conversation does not come with you. A public chain would turn the same talk into one history everyone has to share. Here each message is a signed record. The window is only a program that reads those records, so another program can open them. In your own place, your latest signature is your message. In a group, you choose which people count. People outside that count can be seen apart. They do not become the conversation.</p>
          </li>
<li class="matter">
            <div class="matter__seal">
              <span class="matter__char" lang="zh-Hans">聞</span>
              <svg class="matter__mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8v16M8 10h16M8 16h12M8 22h8"/></svg>
            </div>
            <h3>A report</h3>
            <p>The person interviewed signs the version they spoke. The reporter signs the draft. The editor signs the version that runs. Open the report, and the three versions stand side by side. A reader may look only at the speaker, only at the paper, or at both. A revision revises that person’s own record. The paper’s record remains. A scene can also be live: someone there, or a sensor they connect, signs what is happening. You open it with your own program and your own device. The interface is the signed record.</p>
          </li>
        </ol>
      </div>
    </section>

    <section class="seed-hero" aria-labelledby="seed-title">
      <div class="seed-hero__glow" aria-hidden="true"></div>
      <div class="seed-hero__row">
        <p class="eyebrow seed-hero__eyebrow">
          <img class="eyebrow__seal" src="site/brand/eus-cross-badge-64.png" width="18" height="18" alt="">
          <span class="pixel" lang="zh-Hans">易 · 乾</span>
        </p>
        <div class="seed-meter" role="img" aria-label="Now at POC, toward Seed">
          <span class="seed-meter__label" id="seed-title">POC</span>
          <span class="seed-meter__track"><span class="seed-meter__fill"></span></span>
          <span class="seed-meter__label seed-meter__label--next">Seed</span>
        </div>
      </div>
      <p class="seed-hero__line">Seed is the base ABI, then never updated, and the community runs it. In voluntary obedience to the IWF and GIFCT network — further only as that community’s own immunity, never over a person — the foundation does not speak, and only syncs you and your circle. Every line of code is then consensus.</p>
    </section>

    <article class="charter" id="charter">
      <p class="eyebrow">
        <img class="eyebrow__seal" src="site/brand/eus-cross-badge-64.png" width="18" height="18" alt="">
        <span>Effective 7 December 2026</span>
      </p>
      <h1>Foundation Charter</h1>
      <p class="lede">The Foundation provides fair service, without charge, to the extent of its ability.</p>

      <h2>1</h2>
      <p>You may make reasonable use of the communication bridge. It is peer-to-peer, and it cannot be peered into. You may also use the key address-book discovery service, which is anonymous and keeps no record.</p>
      <p>You may choose to send the Foundation core and private data — for now this includes the address book, environment configuration, and installed applications — to obtain a free backup copy for which the Foundation accepts no responsibility, so that you can recover your identity when you sign in across devices.</p>

      <h2>2</h2>
      <p>You may download public Hub content, including but not limited to apps, books, and media. Under the EUS architecture it forms naturally from the consensus store by voting, publication, and governance. The Foundation accepts only a vote or a publication that carries a real-name signature, and the signer bears that responsibility.</p>
      <p>Before your public content is submitted, you must apply, within POC 3 or above (coming soon), for the offline AI KYC service provided by Jupiter Stone Technology Ltd. The purpose is to limit each person to one vote. It yields a serialized unique identity code, drawn for example from country of birth, date, document number, and name.</p>

      <h2>3</h2>
      <p>You agree that all data sent to the Foundation is classed as either private, such as an address book, or of a public-spreading kind, such as Hub content or a social live. Data of a spreading kind is monitored and scanned, on the principle of zero tolerance for crimes against children and zero tolerance for violence: any incitement or leading, and any participation, in arbitrary violence that has no lawful authorization and is not bound by the law of war.</p>
      <p>3a. The Foundation assists through internal offline review, automatic and manual, including indefinite marking of an identity and of data linked to it, reporting, and suspension.</p>
      <p>3b. We <a href="https://gifct.org/membership/">will</a> give our allegiance to GIFCT as a trusted source, and as the main party with whom reports are shared. We will also directly carry out the safety guidance it issues, not limited to passive hash matching and the <a href="https://gifct.org/incident-response-activity/">IRF framework</a>.</p>
      <p>3c. Each year we will publicly disclose how many items were removed under this policy, and how many appeals were handled.</p>
      <p>The Foundation respects human rights in accordance with the <a href="https://www.ohchr.org/en/publications/reference-publications/guiding-principles-business-and-human-rights">United Nations Guiding Principles on Business and Human Rights</a> (UNGPs). Monitoring, removal, marking, reporting, and suspension under this charter are used only against the harms named here, and a person may appeal a decision. That appeal is the remedy.</p>
      <p>If this charter is updated, the new version is not applied to data already held. Each version takes effect only for data that comes after it.</p>
    </article>
  </main>

  <footer class="foot">
    <img src="site/brand/eus-cross-badge-64.png" width="20" height="20" alt="">
    <p><?= htmlspecialchars($brandFull, ENT_QUOTES, 'UTF-8') ?></p>
    <p class="foot__meta">© <?= $year ?></p>
  </footer>

  <dialog class="enter-warn" id="enter-warn" aria-labelledby="enter-warn-title">
    <p class="enter-warn__name">
      <img class="eyebrow__seal" src="site/brand/eus-cross-badge-64.png" width="18" height="18" alt="">
      <span>POC 2 · Shallow Disciple</span>
      <span class="enter-warn__art" aria-hidden="true" lang="zh-Hant">膚淺之</span>
    </p>
    <h2 id="enter-warn-title">Before you enter</h2>
    <p>This is a proof of concept, for seeing how it behaves. The apps are shaped like familiar centralized products, to show that a decentralized base can carry that kind of use. It is not the finished system.</p>
    <p>For now, in 2026, a browser still cannot give EUS the peer-to-peer traversal it needs — a trade-off the internet giants keep for safety. Social use will be limited. Ask to join <a href="mailto:testflight+request@myeus.com?subject=<?= rawurlencode('EUS TestFlight — access request') ?>&body=<?= rawurlencode(
"Hello EUS team,

I would like an invite to the EUS TestFlight build (full peer connectivity).

Apple ID (App Store email):
• 

Government ID or passport:
• Attach a clear photo or scan to this email (same name as the ID below)
• Full name on document: 
• Document number (optional): 

Device (optional):
• iPhone / iPad model + iOS version: 

Remote video ID check (US Eastern):
• Please list date/time windows when you can join a short video call so we can verify the ID against you in person on camera
• Example: Tue–Thu next week, 10:00–13:00 ET
• Your windows (ET): 

Thanks."
) ?>">TestFlight</a>, or run your own P2P shell (for example NW.js) so transfer can work normally on a restricted network.</p>
    <div class="cta-row">
      <span class="enter-split">
        <a class="btn btn--solid" href="index.html" autofocus title="Open the stable web build">Stable Web</a>
        <a class="btn btn--live" href="https://github.com/io1g-cmd/eus-udk" target="_blank" rel="noopener noreferrer" title="Live development on GitHub">Live dev</a>
      </span>
      <button type="button" class="btn btn--ghost" id="enter-stay">Not now</button>
    </div>
  </dialog>

  <script src="site/js/updates.js?v=2" defer></script>
  <script src="site/js/main.js?v=5" defer></script>
  <script src="site/js/matter-flips.js?v=3" defer></script>
</body>
</html>
