const port = process.env.PORT || "8787";
const url = `http://127.0.0.1:${port}/health`;

try {
  const response = await fetch(url);
  if (!response.ok) {
    console.error(`Health check failed: ${response.status} ${response.statusText}`);
    process.exit(1);
  }
  const body = await response.json();
  if (body.ok !== true) {
    console.error(`Health check returned ok=false: ${JSON.stringify(body)}`);
    process.exit(1);
  }
  console.log("ok");
} catch (error) {
  console.error(`Health check error: ${error.message}`);
  process.exit(1);
}
