import { CALL_EXPRESSION, FUNCTION_DECLARATION, IMPORT_STATEMENT } from "../constants/subModuleType.constants";
import { traverseDirectory } from "../controller/github.controller";
import { TraverseDirectoryError } from "../exceptions/github.exceptions";
import { GetFileContentServiceError, GetRepositoryContentServiceError } from "../exceptions/octokit.exceptions";
import { ExtractSubModulesError, FetchFileNodeError } from "../exceptions/treeSitter.exceptions";
import type { IRepoContext, ISubModule } from "../types/types";
import { resolvePaths } from "./path.utils";
import { fetchFileNode, fetchFunctionCallsFromNode, fetchFunctionDeclarationsFromNode, fetchImportPathsFromNode, fetchImportsFromNode } from "./treesitterNodes.utils";

type ResolvedImport = {
	functionName: string;
	declaredFilePath: string;
	calledFilePath: string;
};

export async function extractSubModules(payload: { repoContext: IRepoContext; userId: string; workspaceId: string }) {
	try {
		const subModules: ISubModule[] = [];
		const resolvedImportPaths: ResolvedImport[] = [];
		// fetch all files
		const allFiles = await traverseDirectory({
			branch: payload.repoContext.branch,
			owner: payload.repoContext.owner,
			repoName: payload.repoContext.repo,
			installationId: payload.repoContext.installationId.toString(),
			userId: payload.userId,
			workspaceId: payload.workspaceId,
		});
		// traverse thorugh every file and fetch function declaration and function call nodes
		for (const filePath of allFiles) {
			console.log(`Processing file: ${filePath}`);
			// fetch file tree sitter
			const { node, decodedString } = await fetchFileNode({
				repoContext: payload.repoContext,
				filePath,
			});
			// in file tree sitter, get function_declaration node types
			const functionDeclarations = node.descendantsOfType(FUNCTION_DECLARATION);
			if (functionDeclarations.length === 0) {
				continue; // Skip files without function declarations
			}
			// fetch code for the functionDeclarations tree sitter
			const codeBlocks = fetchFunctionDeclarationsFromNode({
				decodedString,
				functionDeclarations,
				resolvedPath: filePath,
			});
			// TODO: handle case when a function is called in a function declaration code block

			subModules.push(...codeBlocks);
		}

		for (const filePath of allFiles) {
			const { node, decodedString } = await fetchFileNode({
				repoContext: payload.repoContext,
				filePath,
			});
			// from file tree sitter, fetch node of type call_expression, fetching function calls
			const functionCalls = node.descendantsOfType(CALL_EXPRESSION);
			if (functionCalls.length === 0) {
				continue;
			}
			// fetch code blocks where call_expression is used
			const result = fetchFunctionCallsFromNode({
				decodedString,
				filePath,
				functionCalls,
			});
			// using the same file tree sitter, fetch nodes of type import_statement, fetching imports of the file
			const importNodes = node.descendantsOfType(IMPORT_STATEMENT);
			const imports = fetchImportsFromNode({
				importNodes,
			});
			// import paths 
			const importPaths = fetchImportPathsFromNode({
				importNodes,
			});

			importPaths.forEach((importPath, i) => {
				// "import { add, sub as minus } from './utils'" -> "add, sub as minus"
				const namedImports = imports[i].match(/\{([^}]*)\}/)?.[1] ?? "";
				// "import foo from './x'" -> default import
				const defaultImport = imports[i].match(/^import\s+([A-Za-z_$][\w$]*)/)?.[1];

				const functionNames = [
					...(defaultImport ? [defaultImport] : []),
					...namedImports
						.split(",")
						.map((name) => name.trim())
						.filter(Boolean)
						// for "sub as minus", the local name used in calls is "minus"
						// biome-ignore lint/style/noNonNullAssertion: <>
						.map((name) => name.split(/\s+as\s+/).pop()!),
				];

				const resolvedPath = resolvePaths("src/index.ts", importPath);

				for (const functionName of functionNames) {
					resolvedImportPaths.push({ functionName, declaredFilePath: resolvedPath, calledFilePath: filePath });
				}
			});
			const finalResult = result.filter((r) => resolvedImportPaths.find((impPath) => impPath.functionName === r.name));
			subModules.push(...finalResult);
		}

		return { subModules, resolvedImportPaths };
	} catch (error) {
		if (error instanceof GetRepositoryContentServiceError || error instanceof TraverseDirectoryError || error instanceof GetFileContentServiceError || error instanceof FetchFileNodeError) {
			throw error;
		}
		throw new ExtractSubModulesError("Failed to build module graph", { cause: (error as Error).message  });
	}
}
