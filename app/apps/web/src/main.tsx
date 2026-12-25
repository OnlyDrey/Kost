import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ApplicationBoundary } from "./components/ApplicationBoundary";
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ApplicationBoundary><App /></ApplicationBoundary>
  </React.StrictMode>,
);
