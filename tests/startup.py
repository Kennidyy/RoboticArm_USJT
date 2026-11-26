"""Exercise the documented npm start command from the project root."""

import os
import re
import signal
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def wait_for_url(server, log):
    deadline = time.monotonic() + 30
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
                     "DATA_PATH": str(Path(directory) / "smoke.sqlite")},
                start_new_session=not windows,
            )
            try:
                url = wait_for_url(server, log)
                with sync_playwright() as playwright:
                    browser = playwright.chromium.launch()
                    page = browser.new_page()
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
                        expect(page.get_by_role("heading", name="Aguardando telemetria")).to_be_visible()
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
                    expect(page.get_by_role("button", name="Executar uma vez")).to_be_disabled()
                    navigation.get_by_role("link", name="Treinamento").click()
                    expect(page.get_by_role("heading", name="Treinamento", exact=True)).to_be_visible()
                    samples = root / "presets" / "dados-teste" / "exemplos-exportados-2026-11-13.json"
                    upload = page.get_by_label("Importar exemplos (JSON)")
                    expect(upload).to_be_enabled()
                    upload.set_input_files(samples)
                    expect(page.locator("#training-count")).to_have_text("Exemplos salvos (4)")
                    upload.set_input_files(samples)
                    expect(page.locator("#training-status")).to_have_text("0 exemplo(s) importado(s).")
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
