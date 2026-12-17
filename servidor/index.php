<?php
// Recebe os relatórios de partida do LOQ Runtime. Só grava: nada do que chega pode ser lido por aqui.
declare(strict_types=1);
const MAIOR = 600000;        // bytes por relatório
const POR_PC = 40;           // por computador, por dia
const POR_DIA = 400;         // no total, por dia
const GUARDA_DIAS = 90;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

function fim(int $codigo, string $texto): never {
    http_response_code($codigo);
    echo json_encode(['ok' => $codigo === 200, 'msg' => $texto], JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fim(405, 'LOQ Runtime: recebe relatórios');
if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > MAIOR) fim(413, 'grande demais');
$bruto = file_get_contents('php://input', false, null, 0, MAIOR + 1);
if ($bruto === false || strlen($bruto) > MAIOR) fim(413, 'grande demais');
$d = json_decode($bruto, true, 12);
if (!is_array($d) || ($d['v'] ?? null) !== 1) fim(400, 'formato');
$id = $d['id'] ?? '';
$app = $d['app'] ?? '';
if (!is_string($id) || !preg_match('/\A[0-9a-f]{32}\z/', $id)) fim(400, 'id');
if (!is_string($app) || !preg_match('/\A\d{1,3}\.\d{1,3}\.\d{1,3}\z/', $app)) fim(400, 'app');
if (!is_array($d['pc'] ?? null) || !is_array($d['session'] ?? null) || !is_array($d['lines'] ?? null)) fim(400, 'campos');
if (count($d['lines']) > 800) fim(400, 'linhas');
// Guarda só os campos conhecidos. O endereço de quem enviou não é gravado.
$limpo = ['v' => 1, 'app' => $app, 'id' => $id, 'recebido' => gmdate('c'), 'pc' => $d['pc'], 'session' => $d['session'], 'lines' => array_values(array_filter($d['lines'], 'is_string'))];

$raiz = getenv('LOQ_DADOS') ?: dirname(__DIR__) . '/relatorios';
$hoje = $raiz . '/' . gmdate('Y-m-d');
if (!is_dir($hoje) && !@mkdir($hoje, 0700, true) && !is_dir($hoje)) fim(500, 'pasta');
$trava = fopen($raiz . '/trava', 'c');
if (!$trava || !flock($trava, LOCK_EX)) fim(500, 'trava');
$todos = glob($hoje . '/*.json') ?: [];
$meus = array_filter($todos, fn($f) => str_contains(basename($f), $id));
if (count($todos) >= POR_DIA || count($meus) >= POR_PC) fim(429, 'limite de hoje');
$nome = $hoje . '/' . gmdate('His') . '-' . $id . '-' . bin2hex(random_bytes(3)) . '.json';
if (file_put_contents($nome, json_encode($limpo, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR)) === false) fim(500, 'gravar');
chmod($nome, 0600);
$corte = gmdate('Y-m-d', time() - GUARDA_DIAS * 86400);
foreach (glob($raiz . '/20??-??-??', GLOB_ONLYDIR) ?: [] as $dia) {
    if (basename($dia) < $corte) { array_map('unlink', glob($dia . '/*.json') ?: []); @rmdir($dia); }
}
fim(200, 'recebido');
