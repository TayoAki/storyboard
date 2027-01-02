"use client";

import { useEffect, useState } from "react";
import { Button, Card, Row, Stack } from "@/components/ui";
import { INSTALL_READY, installPrompt, isApple, isInstalled, keepInstallPrompt } from "./browser";
import "./phone.css";

type Here = "installed" | "apple" | "offered" | "other";
/** How to get the app onto the home screen, for the device it is read on; on a computer, a code to open it on the phone. */
export function InstallCard({ qr, address }: { qr: { path: string; size: number } | null; address: string }) {
  const [here, setHere] = useState<Here>("other");
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    const look = () => setHere(isInstalled() ? "installed" : isApple() ? "apple" : installPrompt() ? "offered" : "other");
    look();
    setTouch(matchMedia("(pointer: coarse)").matches);
    window.addEventListener(INSTALL_READY, look);
    return () => window.removeEventListener(INSTALL_READY, look);
  }, []);
  async function install() {
    const prompt = installPrompt();
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice;
    keepInstallPrompt(null); // a browser lets it be used once
  }
  const apple = <ol className="phone-steps"><li>Open this page in Safari.</li><li>Press the Share button.</li><li>Choose “Add to Home Screen”, then “Add”.</li></ol>;
  const android = <ol className="phone-steps"><li>Open this page in Chrome.</li><li>Open the browser’s menu, the three dots.</li><li>Choose “Install app” or “Add to Home screen”.</li></ol>;
  return (
    <Card title={here === "installed" ? "The app is on this device" : "Put it on your home screen"} description={here === "installed" ? "You are using it now." : "It opens like any other app, in a window of its own. Nothing comes from a store."}>
      {here === "installed" ? null : touch ? (
        here === "apple" ? apple : here === "offered" ? <Button variant="primary" icon="download" onClick={() => void install()}>Install</Button> : android
      ) : (
        <Stack gap={4}>
          <div className="phone-install">
            {qr && <svg viewBox={`0 0 ${qr.size} ${qr.size}`} width={148} height={148} role="img" aria-label={`QR code for ${address}`} shapeRendering="crispEdges" className="phone-qr"><path d={qr.path} fill="#000" /></svg>}
            <div><h3>1. Scan this with your phone</h3><p>Or open <strong>{address}</strong> there, and sign in.</p></div>
            <div><h3>2. iPhone and iPad</h3>{apple}</div>
            <div><h3>2. Android</h3>{android}</div>
          </div>
          {here === "offered" && <Row><Button icon="download" onClick={() => void install()}>Install on this computer</Button></Row>}
        </Stack>
      )}
    </Card>
  );
}
