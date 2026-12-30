import { fnRegistry } from "../../private/registry/registry.js";
import { CORS } from "../../private/cors/cors.js";
import { requireUser, authErrorResponse } from "../../private/lib/auth.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @fn resume-pdf
 * GET, authenticated. One application's built resume as a PDF, rendered by
 * RenderCV in the render service.
 *
 *   GET /resume-pdf?id=<uuid>&theme=<RenderCV theme>   → application/pdf
 *
 * 501 when RENDER_SERVICE_URL / RENDER_SERVICE_TOKEN aren't set, 422 with
 * RenderCV's message when it rejects the resume, 504 when the service is
 * cold and didn't answer in time.
 */
export async function handler(event) {
    const cors = CORS(event);
    if (cors?.statusCode) return cors;

    const json = (statusCode, body) => ({ statusCode, headers: cors, body: JSON.stringify(body) });

    if (event.httpMethod !== "GET") return json(405, { message: "Method not allowed" });

    let user;
    try {
        user = await requireUser(event);
    } catch (err) {
        console.error("resume-pdf auth:", err.message);
        return authErrorResponse(err, cors);
    }

    const { id = "", theme } = event.queryStringParameters ?? {};
    if (!UUID.test(id)) return json(400, { message: "id must be a UUID" });

    try {
        const result = await fnRegistry("job-application:PDF")(user.userId, id, theme);
        if (!result.ok) return json(result.status, { message: result.error });
        return {
            statusCode: 200,
            headers: {
                ...cors,
                "Content-Type": "application/pdf",
                "Content-Disposition": `attachment; filename="${result.fileName}"`,
                "Cache-Control": "no-store",
            },
            body: result.pdf.toString("base64"),
            isBase64Encoded: true,
        };
    } catch (err) {
        console.error("Error rendering resume PDF:", err?.message ?? err);
        return json(500, { message: "Internal server error" });
    }
}
