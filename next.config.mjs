const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next", // tests build elsewhere so a running server is not disturbed
  devIndicators: false,
  experimental: { isrFlushToDisk: false }, // an installed app does not write into its own folder
  serverExternalPackages: ["pg", "pg-boss", "drizzle-orm"],
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Referrer-Policy", value: "no-referrer" }] }];
  },
};
export default nextConfig;
