"""
Portfolio Chatbot Server

Main FastAPI application that ties together all modules.
"""
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, RedirectResponse

from config import logger
from routes.chat import router as chat_router
from routes.realtime import router as realtime_router
from routes.token import router as token_router
from routes.voice_chat import router as voice_chat_router

# Initialize FastAPI app
app = FastAPI(
    title="Ankit's Portfolio Chatbot",
    description="AI assistant for Ankit's portfolio",
    version="1.0.0"
)

# --------------------------
# Include Routers (with /api prefix for local dev, matches Vercel behavior)
# --------------------------
app.include_router(chat_router, prefix="/api")
app.include_router(token_router, prefix="/api")
app.include_router(voice_chat_router, prefix="/api")
app.include_router(realtime_router, prefix="/api")

# --------------------------
# Health Check
# --------------------------
@app.get("/api/health")
async def health():
    from services.content import require_site_content

    portfolio = require_site_content()
    return {
        "status": "ok",
        "site_content": {
            "projects": len(portfolio.get("projects", [])),
            "profile": portfolio.get("profile", {}).get("name"),
        },
    }

# --------------------------
# Static File Serving
# --------------------------
@app.get("/")
async def root():
    """Serve index.html at root."""
    return FileResponse("public/index.html")

@app.get("/projects.html")
async def projects_page():
    """Mirror vercel.json's redirect to the projects grid."""
    return RedirectResponse("/?view=projects", status_code=308)

@app.get("/blog/streaming-voice-ai-pipeline")
@app.get("/blog/streaming-voice-ai-pipeline.html")
async def voice_post_redirect():
    """The portfolio post lives in the desk reader only."""
    return RedirectResponse("/projects/portfolio/blog", status_code=308)

@app.get("/projects/{slug}/blog")
async def project_blog(slug: str):
    """Open the desk. The client reads `slug` from the URL; this handler never opens a file by that name."""
    return FileResponse("public/index.html") if slug else FileResponse("public/index.html")

@app.get("/resume")
async def resume_page():
    """Vercel serves the directory's index.html here; StaticFiles doesn't."""
    return FileResponse("public/resume/index.html")

# Serve static files from public folder
class FreshStaticFiles(StaticFiles):
    """Browsers recheck every file, as they do on Vercel, so an edit shows on a plain refresh."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "public, max-age=0, must-revalidate"
        return response


app.mount("/", FreshStaticFiles(directory="public"), name="static")

# --------------------------
# Main Entry Point
# --------------------------
if __name__ == "__main__":
    import uvicorn
    import sys
    
    logger.info("Starting Portfolio Chatbot Server...")
    logger.info("Access at: http://localhost:3001 (use localhost for microphone access)")
    
    # Use import string format for reload to work properly
    if "--reload" in sys.argv or len(sys.argv) == 1:
        # Run with reload enabled (development mode)
        uvicorn.run(
            "server:app",  # Import string format required for reload
            host="0.0.0.0",
            port=3001,
            reload=True,
            reload_includes=["*.py", "*.j2"],
            reload_dirs=[".", "services", "routes", "prompts"],
        )
    else:
        # Run without reload (production mode)
        uvicorn.run(
            app,
            host="0.0.0.0",
            port=3001,
        )
