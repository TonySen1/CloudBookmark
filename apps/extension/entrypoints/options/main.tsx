import React from "react";
import { createRoot } from "react-dom/client";
import { SettingsView } from "../../lib/SettingsView";
import "../../../../packages/motion";

createRoot(document.getElementById("root")!).render(<SettingsView mode="tab" />);
