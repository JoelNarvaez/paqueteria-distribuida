// MongoDB (eventos). La API se conecta a los routers mongos de PC1 y PC2;
// el driver elige uno y cambia al otro si se cae.
import { MongoClient } from 'mongodb';
import { config } from '../config.js';

const cliente = new MongoClient(config.mongo.uri, { serverSelectionTimeoutMS: 5000 });

export const mongo = cliente.db(config.mongo.database);
export const coleccion = nombre => mongo.collection(nombre);
