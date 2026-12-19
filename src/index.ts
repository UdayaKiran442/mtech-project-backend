import type { WebSocketData } from "@socket.io/bun-engine";
import { Hono } from "hono";
import { cors } from "hono/cors";
import connectToNeo4j from "./config/neo4j.config";
import engine from "./config/websocket.config";
import { getFileContent } from "./controller/github.controller";
import { searchSubModulesInDB } from "./repository/subModule.repository";
import v1Router from "./routes";
import { fetchSubModuleNodeDetailsService, queryNeo4jService } from "./services/neo4j.service";
import { getRepositoryContentService } from "./services/octokit.service";
import { generateNanoId } from "./utils/nano.utils";

const app = new Hono();

app.get("/", async (c) => {
	const branchDetails = await getRepositoryContentService(
		{
			branch: "main",
			owner: "UdayaKiran442",
			repo: "dummy-repository",
			installationId: 131321944,
		},
		"src/index.ts",
	);
	console.log(branchDetails);
	return c.json({ success: true, branchDetails });
});

app.get("/test3", async (c) => {
	const fileArchitecture = await getRepositoryContentService({
		branch: "main",
		owner: "UdayaKiran442",
		repo: "dummy-repository",
		installationId: 131321944,
	});
	return c.json({ fileArchitecture });
});

app.get("/test2", async (c) => {
	const branchDetails = await getRepositoryContentService({
		branch: "main",
		owner: "UdayaKiran442",
		repo: "dummy-repository",
		installationId: 131321944,
	});
	return c.json({ success: true, branchDetails });
});

app.get("/test1", (c) => {
	const nanoid = `msg_${generateNanoId()}`;
	return c.text(`Hello World! ${nanoid}`);
});

app.get("/test6", async (c) => {
	const res = await searchSubModulesInDB({
		searchString: "sub ",
		workspaceId: "ws_JyzeFS0u8rAyQsbzbV0I5",
		repoName: "dummy-repository",
		branch: "main",
		userId: "user_sVKE1p866Lg7EPBlyPMAG",
		owner: "UdayaKiran442",
	});
	return c.json({ success: true, res });
});

app.get("/test4", async (c) => {
	const fileContent = await getFileContent(
		{
			branch: "main",
			owner: "UdayaKiran442",
			repoName: "dummy-repository",
			installationId: "131321944",
			userId: "erf",
			workspaceId: "wr",
		},
		"src/utls/utils.ts",
	);

	return c.json({ success: true, fileContent });
});

app.get("/test5", async (c) => {
	const query = `MERGE (f:File {path: $path}) SET f.path = $path, f.fileName = $name, f.type = $type, f.content = $content`;
	await queryNeo4jService(query, {
		path: "src/controller/index.ts",
		name: "index.ts",
		type: "ts",
		content: "console.log('Hello, Neo4j controller!')",
	});
	return c.json({ success: true, message: "File content stored in Neo4j successfully" });
});

app.get("/test7", async (c) => {
	const result = await fetchSubModuleNodeDetailsService({
		branch: "main",
		repoName: "dummy-repository",
		subModuleName: "add",
		subModulePath: "src/index.ts",
		userId: "user_sVKE1p866Lg7EPBlyPMAG",
		workspaceId: "ws_JyzeFS0u8rAyQsbzbV0I5",
		owner: "UdayaKiran442",
	});
	return c.json({ success: true, result });
});

app.get("/test8", async (c) => {
	const branch = "main";
	const repoName = "dummy-repository";
	const subModuleName = "add";
	const subModulePath = "src/index.ts";
	const userId = "user_sVKE1p866Lg7EPBlyPMAG";
	const workspaceId = "ws_JyzeFS0u8rAyQsbzbV0I5";
	const owner = "UdayaKiran442";
	const query = `
  MATCH (f:File {path: $subModulePath})-[:CONTAINS]->(s:SubModule {
    name: $subModuleName,
    repoName: $repoName,
    branch: $branch,
    userId: $userId,
    workspaceId: $workspaceId,
    owner: $owner
  })
  RETURN s
`;

	const params = {
		subModulePath,
		subModuleName,
		repoName,
		branch,
		userId,
		workspaceId,
		owner,
	};
	const driver = await connectToNeo4j();
	const result = await driver.executeQuery(query, params);

	return c.json({ success: true, result });
});

app.get("/neo4j-health-check", async (c) => {
	const driver = await connectToNeo4j();
	if (!driver) {
		return c.text(`Failed to connect to Neo4j database.`);
	}
	const query = driver.session().run("RETURN 'Hello, Neo4j!' AS message");
	const result = await query;
	const message = result.records[0].get("message");
	return c.text(`Hello World! Neo4j connection test successful. Message: ${message}`);
});

app.use(
	"/*",
	cors({
		origin: ["http://localhost:3001"],
	}),
);

app.route("/v1", v1Router);

const { websocket } = engine.handler();

export default {
	port: 3000,
	idleTimeout: 30, // must be greater than the "pingInterval" option of the engine, which defaults to 25 seconds

	fetch(req: Request, server: Bun.Server<WebSocketData>) {
		const url = new URL(req.url);

		if (url.pathname === "/socket.io/") {
			return engine.handleRequest(req, server);
		} else {
			return app.fetch(req, server);
		}
	},

	websocket,
};
