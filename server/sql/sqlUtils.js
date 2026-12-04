import mysql from 'mysql2/promise';
import util from "util";
import readProperty from '../configuration/readConfiguration.js';
import { resolve } from 'path';

const pass = readProperty("sql.password");
const user = readProperty("sql.user");
const server = readProperty("sql.server");
const port = readProperty("sql.port");
const database = readProperty("sql.database");

var config = {
    user: user,
    password: pass,
    host: server,
    port: port,
    database: database
};

const pool = mysql.createPool({
    user: user,
    password: pass,
    host: server,
    port: port,
    database: database,
    waitForConnections: true,
    connectionLimit: 10, 
    queueLimit: 0
});



const executeQuery = async (query, params) => {
    try {
        //const connection = await mysql.createConnection(config);
        const [rows, fields] = await pool.query(query, params);
        //const [rows, fields] = await connection.query(query, params);
        return rows;
    } catch (err) {
        console.log(err);
    }
}

// Ejecuta fn(query) dentro de una transacción. A diferencia de executeQuery, los errores se
// propagan: si algo falla se deshace todo (ROLLBACK) y se lanza el error.
export const withTransaction = async (fn) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const query = async (sql, params) => (await connection.query(sql, params))[0];
        const result = await fn(query);
        await connection.commit();
        return result;
    } catch (err) {
        await connection.rollback().catch(() => {});
        throw err;
    } finally {
        connection.release();
    }
};

export default executeQuery;