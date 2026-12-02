"""Exercise the documented npm start command from the project root."""

import os
import hashlib
import re
import signal
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def wait_for_url(server, log):
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        output = log.read_text(encoding="utf-8", errors="replace")
        if server.poll() is not None:
            raise RuntimeError(f"npm start exited early:\n{output}")
        match = re.search(r"Painel A3 em (http://127\.0\.0\.1:\d+/)", output)
        if match:
            return match.group(1)
        time.sleep(0.1)
    raise TimeoutError(f"Startup timed out:\n{output}")


def main():
    root = Path(__file__).resolve().parents[1]
    windows = os.name == "nt"
    simulation = os.getenv("A3_TEST_SIMULATION") == "1"
    command = ["cmd.exe", "/d", "/c", "npm start"] if windows else ["npm", "start"]
    with tempfile.TemporaryDirectory() as directory:
        log = Path(directory) / "startup.log"
        with log.open("wb") as stream:
            server = subprocess.Popen(
                command, cwd=root, stdout=stream, stderr=subprocess.STDOUT,
                env={**os.environ, "DEVICE_MODE": "SIMULATION",
                     "ENABLE_SIMULATION": "1" if simulation else "0",
                     "DATA_PATH": str(Path(directory) / "smoke.sqlite"),
                     "SORTING_DATA_PATH": str(Path(directory) / "sorting.sqlite")},
                start_new_session=not windows,
            )
            try:
                url = wait_for_url(server, log)
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch()
                    page = browser.new_page()
                    # Use a real cross-origin iframe message exchange, with deterministic test images.
                    page.add_init_script("""(() => { if (location.hostname !== "127.0.0.1") return;
                        if (sessionStorage.getItem('test-model-seeded')) return;
                        const bins = Array(2048).fill(0); bins[1922] = 1; bins[2] = 2;
                        localStorage.setItem('prateleira-modelo-cor-v1', JSON.stringify({classes:['Vermelho','Azul'],bins}));
                        sessionStorage.setItem('test-model-seeded', '1');
                    })();""")
                    page.route("https://vdo.ninja/**", lambda route: route.fulfill(
                        content_type="text/html", body="""<script>
                        window.occupied = false;
                        window.extraPiece = false;
                        window.pieceColor = '#f00';
                        addEventListener('message', event => {
                            if (!event.data?.getVideoFrame) return;
                            const canvas = document.createElement('canvas');
                            canvas.width = 775; canvas.height = 436;
                            const ctx = canvas.getContext('2d');
                            ctx.fillStyle = '#000'; ctx.fillRect(0,0,775,436);
                            if (window.occupied) { ctx.fillStyle = window.pieceColor; ctx.fillRect(275,75,230,85); }
                            if (window.extraPiece) { ctx.fillStyle = '#f00'; ctx.fillRect(30,20,60,50); }
                            canvas.toBlob(blob => event.source.postMessage({
                                action:'image-frame-capture', value:{cib:event.data.cib,streamID:event.data.streamID,imageData:blob}
                            }, event.origin), 'image/png');
                        });
                        </script>"""))
                    page.goto(url)
                    if simulation:
                        page.get_by_role("link", name="Simulador", exact=True).click()
                        run = page.get_by_role("button", name="Executar preset")
                        status = page.locator("#status")
                        expect(status).to_have_text("Pronto")
                        for _ in range(2):
                            run.click()
                            expect(status).to_have_text("Em execução")
                            expect(run).to_be_disabled()
                            expect(status).to_have_text("Concluído", timeout=12000)
                            expect(page.locator("#progress")).to_have_text("100%")
                            expect(run).to_be_enabled()
                        page.get_by_label("Sequência de movimento").select_option("custom")
                        page.get_by_role("button", name="Adicionar pose").click()
                        last_pose = page.get_by_role("group", name="Pose 3")
                        last_pose.get_by_label("Nome", exact=True).fill("Inspeção")
                        last_pose.get_by_label("Ombro").fill("75")
                        run.click()
                        expect(status).to_have_text("Em execução")
                        expect(status).to_have_text("Concluído", timeout=10000)
                        expect(page.locator("#pose")).to_have_text("Inspeção")
                        expect(page.locator("#progress")).to_have_text("100%")
                    else:
                        assert page.request.get(url + "health").json()["environment"] == "DISABLED"
                        for path in ("api/state", "panel.js", "models/braco-a3.glb"):
                            assert page.request.get(url + path).status == 404
                        for path in ("api/run", "api/simulation"):
                            assert page.request.post(url + path).status == 404
                        expect(page.get_by_role("link", name="Simulador", exact=True)).to_have_count(0)
                        page.goto(url + "#simulador")
                        expect(page).to_have_url(url + "#operacao")
                    navigation = page.get_by_role("navigation", name="Áreas do A3")
                    navigation.get_by_role("link", name="Treinamento").click()
                    page.get_by_role("button", name="Análise ao vivo").click()
                    page.get_by_role("button", name="Conectar câmera").click()
                    pairing_link = page.locator("#camera-link").input_value()
                    expect(page.locator("#camera-status")).to_contain_text("Imagem do tablet recebida", timeout=10000)
                    page.reload()
                    expect(page.locator("#camera-link")).to_have_value(pairing_link)
                    page.get_by_role("button", name="Análise ao vivo").click()
                    expect(page.locator("#camera-status")).to_contain_text("Imagem do tablet recebida", timeout=10000)
                    page.get_by_role("button", name="Fechar visualização").click()
                    page.reload()
                    expect(page.get_by_role("button", name="Conectar câmera")).to_be_visible()
                    navigation.get_by_role("link", name="Operação", exact=True).click()
                    if simulation:
                        expect(page.get_by_role("heading", name="Resumo de status")).to_be_visible()
                        operation = page.get_by_role("navigation", name="Operação", exact=True)
                        expect(page.get_by_text("Sinais em tempo real")).to_be_visible()
                        expect(page.locator(".overview-signals")).not_to_have_attribute("open", "")
                        operation.get_by_role("link", name="Controle manual").click()
                        expect(page.get_by_role("heading", name="Modo de operação")).to_be_visible()
                        expect(page.get_by_role("heading", name="Resumo de status")).to_be_hidden()
                    else:
                        expect(page.get_by_role("heading", name="Estado dos atuadores")).to_be_visible()
                        expect(page.locator("#workspace-mode")).to_have_text("USB · 4 atuadores")
                        expect(page.get_by_text("Aguardando telemetria USB.", exact=False)).to_be_visible()
                        operation = page.get_by_role("navigation", name="Operação", exact=True)
                        operation.get_by_role("link", name="Controle manual").click()
                        expect(page.locator("#control-panel")).to_be_visible()
                        expect(page.locator("#motor-B")).to_be_disabled()
                        expect(page.get_by_role("button", name="Conectar ESP32")).to_be_enabled()
                    expect(page.locator(".twin")).to_have_count(0)
                    navigation.get_by_role("link", name="Monitoramento").click()
                    monitoring = page.get_by_role("navigation", name="Monitoramento", exact=True)
                    monitoring.get_by_role("link", name="Diagnóstico").click()
                    scenarios = page.get_by_role("heading", name="Injeção de cenários")
                    if simulation:
                        expect(scenarios).to_be_visible()
                    else:
                        expect(scenarios).to_have_count(0)
                    navigation.get_by_role("link", name="Controle USB").click()
                    expect(page.get_by_role("button", name="Conectar ESP32")).to_be_visible()
                    expect(page.get_by_role("button", name="Instalar firmware")).to_be_enabled()
                    manifest = page.request.get(url + "firmware/manifest.json").json()
                    assert [entry["address"] for entry in manifest] == [0x1000, 0x8000, 0xe000, 0x10000]
                    for entry in manifest:
                        image = page.request.get(url.rstrip("/") + entry["path"])
                        assert image.ok and len(image.body()) == entry["size"]
                        assert hashlib.md5(image.body()).hexdigest() == entry["md5"]
                    assert page.evaluate("import('/firmware/esptool.js').then(m => typeof m.ESPLoader === 'function' && typeof m.Transport === 'function')")
                    expect(page.get_by_role("button", name="Executar uma vez")).to_be_disabled()
                    # Reproduce the CH9102 handshake without moving physical servos.
                    page.evaluate("""() => {
                        let receive;
                        let signalsReleased = false;
                        window.mockColor = null;
                        window.mockCommands = [];
                        window.mockPose = { B:90, A1:90, A2:90, G:90 };
                        window.mockFinish = ticket => { window.mockColor.mode='WAIT_CLEAR'; receive.enqueue(new TextEncoder().encode('SORT_EVENT DONE '+ticket+'\\n')); };
                        const encoder = new TextEncoder();
                        const port = {
                            async open(options) {
                                if (options.baudRate !== 115200 || options.flowControl !== 'none') throw Error('Invalid serial settings');
                                this.readable = new ReadableStream({ start(controller) { receive = controller; } });
                                this.writable = new WritableStream({ write(bytes) {
                                    if (!signalsReleased) return;
                                    const command = new TextDecoder().decode(bytes);
                                    window.mockCommands.push(command.trim());
                                    for (const line of command.trim().split('\\n')) {
                                        const target = line.match(/^(B|A1|A2|G) (\\d+)$/);
                                        if (target) window.mockPose[target[1]] = Number(target[2]);
                                    }
                                    const color = window.mockColor;
                                    const send = line => receive.enqueue(encoder.encode(line + '\\n'));
                                    if (color && command.startsWith('COLOR ')) {
                                        const [_, op, slot] = command.trim().split(' ');
                                        if (op === 'STARTVISION') { color.mode = 'WAITING'; color.vision = true; }
                                        if (op === 'GRANT' && Number(slot) === color.ticket) { color.mode = 'RUNNING'; color.ticket = 0; }
                                        if (op === 'DENY' && Number(slot) === color.ticket) { color.mode = 'WAIT_CLEAR'; color.ticket = 0; }
                                        if (op === 'TRAIN') color.slots[Number(slot)-1][1]++;
                                        if (op === 'BLACK') color.black = true;
                                        if (op === 'WHITE' && window.rejectWhite) { send('COLOR_ACK ERROR CALIBRATION'); return; }
                                        if (op === 'WHITE') { color.white = true; color.calibrated = true; }
                                        if (op === 'EMPTY') color.empty = true;
                                        if (op === 'SAVE') color.slots[Number(slot)-1][0] = 2;
                                        if (op === 'LIST') {
                                            send('COLOR_ROUTE ' + slot + ' 2');
                                            send('COLOR_POSE ' + slot + ' 1 90 90 90 90');
                                            send('COLOR_POSE ' + slot + ' 2 90 90 90 90');
                                        }
                                        send('COLOR_ACK OK SAVED');
                                    }
                                    if (color && command.startsWith('SORT ')) {
                                        const [_,op,ticket] = command.trim().split(' ');
                                        if (op === 'ARM') { Object.assign(color,{mode:'WAITING',sorting:true,vision:true,visionProtocol:2}); send('SORT_ACK OK ARMED'); }
                                        if (op === 'BEGIN') send('SORT_ACK OK BEGIN');
                                        if (op === 'STEP') send('SORT_ACK OK STEP');
                                        if (op === 'RUN') {color.mode='RUNNING';send('SORT_ACK OK RUNNING');}
                                        if (op === 'DENY') {color.mode='WAIT_CLEAR';send('SORT_ACK OK DENIED');}
                                        if (op === 'CONFIRM') send('SORT_ACK OK CONFIRMED');
                                    }
                                    if (color && command.includes('STOP')) { color.mode = 'MANUAL'; color.sorting = false; color.visionProtocol = 1; color.vision = false; color.ticket = 0; color.slot = 0; color.step = 0; }
                                    if (color && command.includes('STATUS')) {
                                        color.seq++;
                                        send('COLOR ' + JSON.stringify(color));
                                    }
                                    if (command.includes('STATUS')) {
                                        const p = window.mockPose;
                                        send('Angulos comandados: B='+p.B+' A1='+p.A1+' A2='+p.A2+' G='+p.G);
                                        send('Movimento: parado | Rascunho: 0 | Preset salvo: 0');
                                    }
                                    if (command.includes('LIST')) receive.enqueue(encoder.encode('Nenhum preset salvo.\\n'));
                                    if (command.includes('STOP')) receive.enqueue(encoder.encode('Movimento interrompido.\\n'));
                                } });
                            },
                            async setSignals(signals) {
                                signalsReleased = signals.dataTerminalReady === false && signals.requestToSend === false;
                            },
                            async close() {},
                        };
                        Object.defineProperty(navigator, 'serial', { configurable: true, value: { requestPort: async () => port } });
                    }""")
                    page.get_by_role("button", name="Conectar ESP32").click()
                    expect(page.locator("#usb-connection")).to_have_text("ESP32 conectado")
                    navigation.get_by_role("link", name="Operação", exact=True).click()
                    expect(page.get_by_role("heading", name="Estado dos atuadores")).to_be_visible()
                    expect(page.locator("#workspace-mode")).to_have_text("USB · 4 atuadores")
                    expect(page.locator("#operations-root").get_by_text("90°", exact=True)).to_have_count(4)
                    operation.get_by_role("link", name="Controle manual").click()
                    expect(page.locator("#control-panel")).to_be_visible()
                    expect(page.locator("#motor-B")).to_be_enabled()
                    expect(page.get_by_role("button", name="Desconectar", exact=True)).to_be_visible()
                    navigation.get_by_role("link", name="Monitoramento").click()
                    expect(page.locator("#control-panel")).to_be_hidden()
                    expect(page.get_by_role("heading", name="Estado dos atuadores")).to_be_visible()
                    expect(page.locator("#workspace-mode")).to_have_text("USB · 4 atuadores")
                    expect(page.locator("#operations-root").get_by_text("90°", exact=True)).to_have_count(4)
                    expect(page.get_by_role("button", name="CSV", exact=True)).to_be_enabled()
                    monitoring.get_by_role("link", name="Calibração").click()
                    expect(page.get_by_role("heading", name="Garra", exact=True)).to_be_visible()
                    expect(page.locator("#operations-root").get_by_text("80°", exact=True)).to_be_visible()
                    monitoring.get_by_role("link", name="Diagnóstico").click()
                    expect(page.get_by_text("Web Serial · CH9102")).to_be_visible()
                    expect(page.get_by_text("Último STATUS confirmado")).to_be_visible()
                    navigation.get_by_role("link", name="Sensor de cor").click()
                    expect(page.locator("#color-connection")).to_contain_text("Instale o firmware A3")
                    expect(page.locator("#sort-preview")).to_be_hidden()
                    expect(page.locator("#sort-overlay")).to_be_hidden()
                    expect(page.locator("#sort-preview-empty")).to_be_visible()
                    expect(page.locator("#sort-arm")).to_be_disabled()
                    page.evaluate("""() => { window.mockColor = {
                        seq: 0, valid: true, stable: true, hardware: true, raw: [1200,900,800,2800],
                        rgb: [200,40,30], black: false, white: false, calibrated: false, empty: false,
                        present: false, class: 0, mode: 'MANUAL', fault: '', slot: 0, step: 0,
                        threshold: 20, rejected: 0, aborted: 0, draft: 2, visionProtocol:1, vision:false, ticket:0,
                        ir:false, irRaw:false, irAnalog:0, sorting:false, sortProtocol:1, sortTesting:false, ticketRgb:[200,40,30],
                        slots: Array.from({length:6}, () => [0,0,0])
                    }; }""")
                    expect(page.locator("#color-connection")).to_have_text("TCS3200 e IR · protocolo ativo")
                    expect(page.locator("#detected-color")).to_have_text("Prévia sem calibração")
                    expect(page.locator("#color-swatch")).to_have_css("background-color", "rgb(255, 191, 170)")
                    page.get_by_role("button", name="Capturar preto").click()
                    expect(page.locator("#color-calibration")).to_contain_text("Preto: OK")
                    expect(page.locator("#color-feedback")).to_have_text("Referência preta salva.")
                    page.evaluate("window.rejectWhite = true")
                    page.get_by_role("button", name="Capturar branco").click()
                    expect(page.locator("#color-feedback")).to_contain_text("Referências incompatíveis")
                    expect(page.locator("#color-calibration")).not_to_contain_text("Branco: OK")
                    page.evaluate("window.rejectWhite = false")
                    page.get_by_role("button", name="Capturar branco").click()
                    expect(page.locator("#color-feedback")).to_have_text("Referência branca salva.")
                    expect(page.locator("#color-calibration")).to_contain_text("Branco: OK")
                    expect(page.locator("#color-swatch")).to_have_css("background-color", "rgb(200, 40, 30)")
                    page.get_by_role("button", name="Capturar vazio").click()
                    expect(page.locator("#color-calibration")).to_contain_text("Vazio: OK")
                    navigation.get_by_role("link", name="Treinamento").click()
                    page.get_by_role("button", name="Análise ao vivo").click()
                    page.get_by_role("button", name="Conectar câmera").click()
                    assert page.locator("#camera-link").evaluate("input => { const params = new URL(input.value).searchParams; return params.get('aspectratio') === 'landscape' && params.has('forcelandscape'); }")
                    assert page.locator(".camera-feed").evaluate("element => element.clientWidth > element.clientHeight")
                    navigation.get_by_role("link", name="Sensor de cor").click()
                    expect(page.locator("#vision-health")).to_contain_text("Visão ativa", timeout=15000)
                    expect(page.locator("#sort-preview")).to_be_visible()
                    assert page.locator("#sort-preview").evaluate("img => img.complete && img.naturalWidth > img.naturalHeight && img.naturalHeight > 0")
                    expect(page.locator("#sort-preview-empty")).to_be_hidden()
                    expect(page.locator("#sort-overlay")).to_be_visible()
                    camera = page.frame(url=re.compile(r"https://vdo\.ninja/"))
                    assert camera is not None
                    camera.evaluate("window.occupied = true; window.extraPiece = true")
                    detections = page.locator("#sort-overlay .sort-detection")
                    expect(detections).to_have_count(2, timeout=8000)
                    expect(page.locator("#sort-overlay .sort-rect")).to_have_count(0)
                    actual = detections.evaluate_all("boxes => boxes.map(box => ['left','top','width','height'].map(key => parseFloat(box.style[key])/100))")
                    for box, expected in zip(actual, [[30/775,20/436,60/775,50/436],[275/775,75/436,230/775,85/436]]):
                        assert all(abs(a-b)<.01 for a,b in zip(box,expected)), (box,expected)
                    camera.evaluate("window.occupied = false; window.extraPiece = false")
                    expect(detections).to_have_count(0, timeout=8000)
                    page.locator("#sort-add-color").click()
                    color = page.locator("#sort-colors .sort-editor").first
                    color.get_by_label("Nome", exact=True).fill("Peça coral")
                    color.get_by_label("Classe treinada").fill("Vermelho")
                    expect(color.locator(".sort-color-value")).to_have_text("Sem captura")
                    expect(color.locator("input[type=color]")).to_have_count(0)
                    color.get_by_role("button", name="Capturar RGB").click()
                    expect(color).to_contain_text("1 amostra(s)")
                    expect(color.get_by_label("Nome", exact=True)).to_have_value("Peça coral")
                    expect(color.locator(".sort-color-swatch")).to_have_css("background-color", "rgb(200, 40, 30)")
                    expect(color.locator(".sort-color-value")).to_have_text("#C8281E")
                    assert page.evaluate("async () => (await (await fetch('/api/sorting')).json()).config.colors[0].displayColor") == "#c8281e"
                    page.locator("#sort-add-sector").click()
                    drawing = page.locator("#sort-draw-layer")
                    expect(drawing).to_be_visible()
                    bounds = drawing.bounding_box()
                    assert bounds is not None
                    def point(x, y):
                        return bounds['x'] + x * bounds['width'], bounds['y'] + y * bounds['height']
                    page.mouse.move(*point(.6516, .367))
                    page.mouse.down()
                    page.mouse.move(*point(.3548, .172), steps=8)
                    expect(page.locator("#sort-draw-rect")).to_be_visible()
                    page.mouse.up()
                    sector = page.locator("#sort-sectors .sort-editor").first
                    expect(sector).to_be_visible()
                    expect(sector.get_by_label("Preset")).to_have_value("")
                    expect(sector.get_by_label("Cor associada")).to_have_value("")
                    expect(sector.get_by_label("Habilitado")).not_to_be_checked()
                    mapped = page.evaluate("async () => (await (await fetch('/api/sorting')).json()).config")
                    assert mapped['presets'] == [] and mapped['sectors'][0]['presetId'] is None
                    assert all(abs(a-b)<.01 for a,b in zip(mapped['sectors'][0]['region'], [.3548,.172,.6516,.367]))
                    camera = page.frame(url=re.compile(r"https://vdo\.ninja/"))
                    assert camera is not None
                    camera.evaluate("window.occupied = true")
                    marker = page.locator("#sort-map .sort-map-tile[data-state=OCCUPIED] .sort-piece")
                    expect(marker).to_have_css("background-color", "rgb(200, 40, 30)", timeout=8000)
                    expect(page.locator("#sort-shelf")).to_contain_text("Peça coral")
                    assert page.evaluate("async () => (await (await fetch('/api/sorting')).json()).allocations.length") == 0
                    camera.evaluate("window.pieceColor = '#00f'")
                    expect(marker).to_have_css("background-color", "rgb(0, 0, 255)", timeout=8000)
                    expect(page.locator("#sort-shelf")).to_contain_text("Azul · #0000FF")
                    expect(page.locator("#sort-shelf")).not_to_contain_text("cor estimada")
                    camera.evaluate("window.occupied = false; window.pieceColor = '#f00'")
                    expect(page.locator("#sort-map .sort-piece")).to_have_count(0, timeout=8000)
                    navigation.get_by_role("link", name="Controle USB").click()
                    page.locator("#sort-add-preset").click()
                    expect(page.locator("#sort-presets .sort-editor")).to_have_count(1)
                    preset = page.locator("#sort-presets .sort-editor").first
                    readiness = preset.locator("[data-preset-readiness]")
                    test_preset = preset.get_by_role("button", name="Testar preset salvo")
                    expect(readiness).to_contain_text("Adicione e salve pelo menos uma pose diferente")
                    test_preset.click()
                    expect(page.locator("#sort-preset-feedback")).to_contain_text("Adicione e salve pelo menos uma pose diferente")
                    preset.get_by_label("Nome", exact=True).fill("Alocação 1")
                    rows = preset.locator(".sort-pose:not(.sort-return)")
                    expect(rows).to_have_count(1)
                    expect(preset.locator(".sort-return")).to_contain_text("Retorno à origem")
                    def move_mock_pose(angles):
                        page.evaluate("""angles => {
                            for (const [i, joint] of ['B','A1','A2','G'].entries()) {
                                const slider = document.getElementById('motor-'+joint);
                                slider.value = angles[i];
                                slider.dispatchEvent(new Event('input', {bubbles:true}));
                            }
                        }""", angles)
                    expected_poses = [[90,90,90,90], [80,65,110,95], [120,75,100,80]]
                    for index, angles in enumerate(expected_poses[1:], start=2):
                        move_mock_pose(angles)
                        preset.get_by_role("button", name="Capturar pose atual").click()
                        expect(rows).to_have_count(index)
                        expect(rows.nth(index-1).locator("strong")).to_have_text(str(index))
                        for joint, value in zip(["B","A1","A2","G"], angles):
                            expect(rows.nth(index-1).get_by_label(joint, exact=True)).to_have_value(str(value))
                    preset.get_by_role("button", name="Salvar preset").click()
                    expect(preset.get_by_label("Nome", exact=True)).to_have_value("Alocação 1")
                    saved = page.evaluate("async () => (await (await fetch('/api/sorting')).json()).config.presets[0].steps")
                    assert saved == [{"angles": angles, "waitMs": 150} for angles in expected_poses + [expected_poses[0]]], saved
                    expect(rows).to_have_count(3)
                    for index, angles in enumerate(expected_poses):
                        for joint, value in zip(["B","A1","A2","G"], angles):
                            expect(rows.nth(index).get_by_label(joint, exact=True)).to_have_value(str(value))
                    move_mock_pose([80,90,90,90])
                    expect(readiness).to_contain_text("Pose atual: B 80°")
                    expect(readiness).to_contain_text("Retorne à origem")
                    test_preset.click()
                    expect(page.locator("#sort-preset-feedback")).to_contain_text("Retorne à origem")
                    assert page.evaluate("!window.mockCommands.some(c => c.startsWith('SORT TESTBEGIN'))")
                    move_mock_pose(expected_poses[0])
                    expect(readiness).to_contain_text("Pronto para testar o preset salvo")
                    navigation.get_by_role("link", name="Sensor de cor").click()
                    sector.get_by_label("Preset").select_option(label="Alocação 1")
                    sector.get_by_label("Cor associada").select_option(label="Peça coral")
                    for label, value in [("Esquerda %","35.48"),("Topo %","17.20"),("Direita %","65.16"),("Base %","36.70")]:
                        sector.get_by_label(label).fill(value)
                    sector.get_by_role("button", name="Salvar", exact=True).click()
                    expect(sector.get_by_label("Esquerda %")).to_have_value("35.48")
                    configured = page.evaluate("async () => (await (await fetch('/api/sorting')).json()).config")
                    assert configured['sectors'][0]['colorId'] == configured['colors'][0]['id']
                    assert not configured['sectors'][0]['enabled']
                    expect(page.locator("#sort-readiness")).to_contain_text("Habilite e salve um setor")
                    sector.get_by_label("Habilitado").check()
                    camera.evaluate("window.occupied = true")
                    expect(sector.locator("[data-sector-readiness]")).to_contain_text("Câmera detecta:", timeout=8000)
                    sector.get_by_role("button", name="Capturar fundo vazio").click()
                    expect(page.locator("#color-feedback")).to_contain_text("câmera detectou")
                    camera.evaluate("window.occupied = false")
                    expect(sector.locator("[data-sector-readiness]")).to_contain_text("Região sem peças detectadas", timeout=8000)
                    accept_dialog = lambda dialog: dialog.accept()
                    page.on("dialog", accept_dialog)
                    sector.get_by_role("button", name="Capturar fundo vazio").click()
                    expect(sector).to_contain_text("Referência vazia salva")
                    expect(sector.get_by_label("Habilitado")).to_be_checked()
                    assert page.evaluate("async () => (await (await fetch('/api/sorting')).json()).config.sectors[0].enabled")
                    expect(page.locator("#sort-shelf")).to_contain_text("Livre", timeout=8000)
                    arm = page.locator("#sort-arm")
                    expect(arm).to_be_enabled()
                    # A blocking confirmation can outlive the USB and camera freshness windows.
                    page.evaluate("""() => {
                        const original = window.confirm;
                        window.confirm = message => {
                            if (!message.startsWith('Armar o braço')) return original(message);
                            const end = Date.now() + 2200;
                            while (Date.now() < end) {}
                            return true;
                        };
                        window.armCommandStart = window.mockCommands.length;
                    }""")
                    arm.click()
                    expect(page.locator("#color-mode")).to_have_text("Aguardando peça", timeout=10000)
                    expect(page.locator("#color-feedback")).to_have_text("Automático armado.")
                    assert page.evaluate("window.mockCommands.slice(window.armCommandStart).filter(c => c === 'SORT ARM').length") == 1
                    assert page.evaluate("!window.mockCommands.slice(window.armCommandStart).includes('STOP')")
                    page.evaluate("Object.assign(window.mockColor, {ir:true,irRaw:true,mode:'AWAIT_VISION',ticket:40,ticketRgb:[10,20,240]})")
                    expect(page.locator("#color-feedback")).to_contain_text("Cor não cadastrada ou ambígua")
                    assert page.evaluate("window.mockCommands.includes('SORT DENY 40') && !window.mockCommands.includes('SORT RUN 40')")
                    page.evaluate("Object.assign(window.mockColor, {ir:false,irRaw:false,mode:'WAITING',ticket:0,ticketRgb:[200,40,30]})")
                    expect(page.locator("#color-mode")).to_have_text("Aguardando peça")
                    page.evaluate("Object.assign(window.mockColor, {ir:true,irRaw:true,mode:'AWAIT_VISION',ticket:41})")
                    expect(page.locator("#color-mode")).to_have_text("Executando rota", timeout=8000)
                    assert page.evaluate("window.mockCommands.filter(c => c === 'SORT RUN 41').length") == 1
                    assert page.evaluate("window.mockCommands.includes('SORT STEP 41 1 80 65 110 95 150')")
                    camera = page.frame(url=re.compile(r"https://vdo\.ninja/"))
                    assert camera is not None
                    camera.evaluate("window.occupied = true")
                    # Trigger the firmware completion event through the mock serial port.
                    page.evaluate("window.mockFinish(41)")
                    expect(page.locator("#sort-shelf")).to_contain_text("Ocupado", timeout=8000)
                    expect(page.locator("#sort-shelf")).to_contain_text("Peça coral")
                    expect(page.locator("#sort-map .sort-map-tile[data-state=OCCUPIED] .sort-piece")).to_be_visible()
                    expect(page.locator("#sort-map .sort-map-tile[data-state=OCCUPIED] .sort-piece")).to_have_css("background-color", "rgb(200, 40, 30)")
                    expect(page.locator("#color-feedback")).to_contain_text("confirmada", timeout=8000)
                    page.evaluate("Object.assign(window.mockColor, {mode:'AWAIT_VISION',ticket:42})")
                    expect(page.locator("#color-mode")).to_have_text("Aguardando retirada", timeout=8000)
                    expect(page.locator("#color-feedback")).to_contain_text("Não há setor livre")
                    assert page.evaluate("window.mockCommands.includes('SORT DENY 42') && !window.mockCommands.includes('SORT RUN 42')")
                    navigation.get_by_role("link", name="Controle USB").click()
                    expect(page.locator("#motor-B")).to_be_disabled()
                    navigation.get_by_role("link", name="Treinamento").click()
                    page.get_by_role("button", name="Fechar visualização").click()
                    navigation.get_by_role("link", name="Sensor de cor").click()
                    expect(page.locator("#color-mode")).to_have_text("Manual", timeout=6000)
                    expect(page.locator("#sort-preview")).to_be_hidden()
                    expect(page.locator("#sort-overlay")).to_be_hidden()
                    expect(page.locator("#sort-preview-empty")).to_be_visible()
                    assert page.evaluate("window.mockCommands.includes('STOP')")
                    # Run the same physical-control protocol with the camera closed.
                    page.locator("#sort-operation-mode").select_option("sensor")
                    expect(page.locator("#sort-reuse")).not_to_be_checked()
                    page.locator("#sort-shelf").get_by_role("button", name="Liberar setor").click()
                    expect(page.locator("#color-feedback")).to_have_text("Setor liberado.")
                    sector.get_by_label("Esquerda %").fill("35.00")
                    sector.get_by_role("button", name="Salvar", exact=True).click()
                    expect(sector).to_contain_text("Sem referência vazia")
                    page.evaluate("Object.assign(window.mockColor, {ir:false,irRaw:false,ticketRgb:[200,40,30]})")
                    expect(arm).to_be_enabled()
                    arm.click()
                    expect(page.locator("#color-feedback")).to_have_text("Automático armado.", timeout=10000)
                    expect(page.locator("#sort-operation-mode")).to_be_disabled()
                    expect(page.locator("#sort-reuse")).to_be_disabled()
                    page.evaluate("Object.assign(window.mockColor, {ir:true,irRaw:true,mode:'AWAIT_VISION',ticket:43,ticketRgb:[200,40,30]})")
                    expect(page.locator("#color-mode")).to_have_text("Executando rota", timeout=8000)
                    assert page.evaluate("window.mockCommands.filter(c => c === 'SORT RUN 43').length") == 1
                    page.evaluate("window.mockFinish(43)")
                    expect(page.locator("#color-feedback")).to_contain_text("sem confirmação visual", timeout=8000)
                    assert page.evaluate("async () => (await (await fetch('/api/sorting')).json()).allocations.find(a => a.ticket===43).state === 'UNKNOWN'")
                    assert page.evaluate("window.mockCommands.includes('SORT CONFIRM 43')")
                    page.evaluate("Object.assign(window.mockColor, {mode:'AWAIT_VISION',ticket:44})")
                    expect(page.locator("#color-feedback")).to_contain_text("Não há setor disponível")
                    assert page.evaluate("window.mockCommands.includes('SORT DENY 44') && !window.mockCommands.includes('SORT RUN 44')")
                    page.locator("#sort-stop").click()
                    expect(page.locator("#color-mode")).to_have_text("Manual", timeout=6000)
                    page.locator("#sort-reuse").check()
                    page.evaluate("Object.assign(window.mockColor, {ir:false,irRaw:false,ticketRgb:[200,40,30]})")
                    expect(arm).to_be_enabled()
                    arm.click()
                    expect(page.locator("#color-feedback")).to_have_text("Automático armado.", timeout=10000)
                    page.evaluate("Object.assign(window.mockColor, {ir:true,irRaw:true,mode:'AWAIT_VISION',ticket:45,ticketRgb:[200,40,30]})")
                    expect(page.locator("#color-mode")).to_have_text("Executando rota", timeout=8000)
                    assert page.evaluate("window.mockCommands.filter(c => c === 'SORT RUN 45').length") == 1
                    page.evaluate("window.mockFinish(45)")
                    expect(page.locator("#color-feedback")).to_contain_text("sem confirmação visual", timeout=8000)
                    assert page.evaluate("async () => {const records=(await (await fetch('/api/sorting')).json()).allocations.filter(a => [43,45].includes(a.ticket));return records.length===2 && records.every(a=>a.state==='UNKNOWN') && records.find(a=>a.ticket===45).reuse===true;}")
                    page.locator("#sort-stop").click()
                    expect(page.locator("#color-mode")).to_have_text("Manual", timeout=6000)
                    page.locator("#sort-shelf").get_by_role("button", name="Liberar setor").click()
                    expect(page.locator("#color-feedback")).to_have_text("Setor liberado.")
                    assert page.evaluate("async () => (await (await fetch('/api/sorting')).json()).allocations.filter(a=>[43,45].includes(a.ticket)).every(a=>a.state==='RELEASED')")
                    page.locator("#sort-operation-mode").select_option("vision")
                    expect(page.locator("#sort-reuse")).to_be_hidden()
                    page.locator("#sort-operation-mode").select_option("sensor")
                    expect(page.locator("#sort-reuse")).not_to_be_checked()
                    navigation.get_by_role("link", name="Controle USB").click()
                    page.get_by_role("button", name="Desconectar", exact=True).click()
                    expect(page.locator("#usb-connection")).to_have_text("Desconectado")
                    if not simulation:
                        navigation.get_by_role("link", name="Monitoramento").click()
                        expect(page.get_by_text("Conexão interrompida. Os dados anteriores são históricos.")).to_be_visible()
                        expect(page.get_by_role("heading", name="Ângulos comandados")).to_be_visible()
                    navigation.get_by_role("link", name="Treinamento").click()
                    page.locator("#show-training").click()
                    expect(page.get_by_role("heading", name="Treinamento", exact=True)).to_be_visible()
                    samples = root / "presets" / "dados-teste" / "exemplos-exportados-2026-11-13.json"
                    upload = page.get_by_label("Importar exemplos (JSON)")
                    expect(upload).to_be_enabled()
                    upload.set_input_files(samples)
                    expect(page.locator("#training-count")).to_have_text("Exemplos salvos (4)")
                    upload.set_input_files(samples)
                    expect(page.locator("#training-status")).to_have_text("0 exemplo(s) importado(s).")
                    delete_example = page.get_by_role("button", name="Excluir exemplo:", exact=False).first
                    expect(delete_example).to_be_enabled()
                    page.remove_listener("dialog", accept_dialog)
                    page.once("dialog", lambda dialog: dialog.dismiss())
                    delete_example.click()
                    expect(page.locator("#training-count")).to_have_text("Exemplos salvos (4)")
                    assert page.evaluate("localStorage.getItem('prateleira-modelo-cor-v1') !== null")
                    page.once("dialog", lambda dialog: dialog.accept())
                    delete_example.click()
                    expect(page.locator("#training-count")).to_have_text("Exemplos salvos (3)")
                    expect(page.locator("#training-test")).to_be_disabled()
                    assert page.evaluate("localStorage.getItem('prateleira-modelo-cor-v1') === null")
                    expect(page.locator("#training-model-status")).to_contain_text("Nenhum modelo de cor ativo")
                    page.reload()
                    navigation.get_by_role("link", name="Treinamento").click()
                    page.locator("#show-training").click()
                    expect(page.locator("#training-count")).to_have_text("Exemplos salvos (3)")
                    expect(page.locator("#training-test")).to_be_disabled()
                    page.get_by_role("button", name="Análise ao vivo").click()
                    expect(page.get_by_role("heading", name="Câmera do tablet")).to_be_visible()
                    if simulation:
                        navigation.get_by_role("link", name="Simulador", exact=True).click()
                        expect(page.locator("#pose")).to_have_text("Inspeção")
                    browser.close()
            finally:
                if server.poll() is None:
                    if windows:
                        subprocess.run(["taskkill", "/T", "/F", "/PID", str(server.pid)], check=True)
                    else:
                        os.killpg(server.pid, signal.SIGTERM)
                    server.wait(timeout=10)


if __name__ == "__main__":
    main()
