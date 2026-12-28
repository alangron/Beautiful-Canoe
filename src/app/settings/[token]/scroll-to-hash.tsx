"use client";

import { useEffect } from "react";

/**
 * Scrolls to the part of the page named in the address, such as #share. The settings arrive after the page itself,
 * so the browser often looks for that part before it exists and stays at the top.
 */
export function ScrollToHash() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  return null;
}
