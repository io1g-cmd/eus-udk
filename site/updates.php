<?php
declare(strict_types=1);

function eus_updates(): array
{
    $file = __DIR__ . '/updates.sqlite';
    if (!is_file($file)) {
        return [];
    }
    $pdo = new PDO('sqlite:' . $file, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    return $pdo->query(
        'SELECT published, title, body, seal FROM updates ORDER BY published DESC, id DESC'
    )->fetchAll();
}

function eus_inline(string $text): string
{
    $safe = htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
    return preg_replace_callback(
        '~\[([^\]]+)\]\((https?://[^)\s]+)\)~',
        static function (array $m): string {
            return '<a href="' . $m[2] . '">' . $m[1] . '</a>';
        },
        $safe
    ) ?? $safe;
}

function eus_update_item(array $row): string
{
    $iso = htmlspecialchars((string) $row['published'], ENT_QUOTES, 'UTF-8');
    $shown = htmlspecialchars(
        date('j F Y', strtotime((string) $row['published']) ?: time()),
        ENT_QUOTES,
        'UTF-8'
    );
    $title = htmlspecialchars((string) $row['title'], ENT_QUOTES, 'UTF-8');
    $seal = htmlspecialchars(trim((string) ($row['seal'] ?? '')), ENT_QUOTES, 'UTF-8');
    $parts = preg_split("/\n\n+/", trim((string) $row['body'])) ?: [];
    $body = '';
    foreach ($parts as $part) {
        if ($part === '') {
            continue;
        }
        $body .= '<p>' . eus_inline($part) . '</p>';
    }
    $mark = $seal !== ''
        ? '<span class="update__seal" aria-hidden="true" lang="zh-Hant">' . $seal . '</span>'
        : '';
    return '<li class="update">'
        . $mark
        . '<time datetime="' . $iso . '">' . $shown . '</time>'
        . '<h3>' . $title . '</h3>'
        . '<div class="update__body">' . $body . '</div>'
        . '</li>';
}
