export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return Response.json({
        success: true,
        message: "AL-AMIN LUXE GROUP payment server is ready."
      });
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json(
        { success: false, message: "API endpoint not found." },
        { status: 404 }
      );
    }

    return env.ASSETS.fetch(request);
  }
};